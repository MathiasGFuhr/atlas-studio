import { randomUUID } from 'node:crypto'
import { getDb } from '../../db/database'
import type { FlowBridgeStatus } from '../../../shared/flowStudio'

export type FlowSessionOwner = 'none' | 'extension_bridge' | 'video_queue'

export interface FlowSessionArbitrationState {
  owner: FlowSessionOwner
  reason: string | null
  activeLeaseId: string | null
}

type ArbitratorProbes = {
  getExtensionStatus?: () => Pick<
    FlowBridgeStatus,
    'extensionConnected' | 'queueState' | 'inFlightCount'
  > | null
  hasRunningRealVideoBatch?: () => boolean
}

type ActiveLease = {
  leaseId: string
  owner: Exclude<FlowSessionOwner, 'none'>
  expiresAtMs: number
  /** Portadores ativos do mesmo dono: a sessão só é liberada quando o ÚLTIMO portador libera (ou o TTL expira). */
  holders: Set<string>
}

let probes: ArbitratorProbes = {}
let activeLease: ActiveLease | null = null

const DEFAULT_LEASE_TTL_MS = 120_000

export function registerFlowSessionProbes(next: Partial<ArbitratorProbes>) {
  probes = { ...probes, ...next }
}

export function resetFlowSessionProbesForTest() {
  probes = {}
  activeLease = null
}

function pruneExpiredLease(nowMs = Date.now()) {
  if (activeLease && activeLease.expiresAtMs <= nowMs) {
    activeLease = null
  }
}

function defaultHasRunningRealVideoBatch(): boolean {
  try {
    const row = getDb()
      .prepare(
        `SELECT 1 AS ok
         FROM flow_video_batches
         WHERE status = 'running' AND COALESCE(provider_id, 'flowpilot') != 'mock'
         LIMIT 1`,
      )
      .get() as { ok?: number } | undefined
    return Boolean(row?.ok)
  } catch {
    return false
  }
}

export function inspectFlowSessionArbitration(): FlowSessionArbitrationState {
  pruneExpiredLease()

  if (activeLease) {
    return {
      owner: activeLease.owner,
      activeLeaseId: activeLease.leaseId,
      reason:
        activeLease.owner === 'extension_bridge'
          ? 'Sessão do Google Flow reservada atômicamente pela extensão Chrome (lease ativo).'
          : 'Sessão do Google Flow reservada atômicamente pelo lote de vídeos FlowPilot/MCP (lease ativo).',
    }
  }

  const ext = probes.getExtensionStatus?.() ?? null
  const extActive = Boolean(
    ext?.extensionConnected && (ext.queueState === 'running' || (ext.inFlightCount ?? 0) > 0),
  )
  if (extActive) {
    return {
      owner: 'extension_bridge',
      activeLeaseId: null,
      reason:
        'Sessão do Google Flow em uso pela extensão Chrome (fila ativa). Pause a fila da extensão antes de iniciar geração via FlowPilot/MCP.',
    }
  }

  const videoRunning = (probes.hasRunningRealVideoBatch ?? defaultHasRunningRealVideoBatch)()
  if (videoRunning) {
    return {
      owner: 'video_queue',
      activeLeaseId: null,
      reason:
        'Sessão do Google Flow em uso pelo lote de vídeos (FlowPilot/MCP). Pause ou aguarde o lote terminar antes de disparar pela extensão.',
    }
  }

  return { owner: 'none', reason: null, activeLeaseId: null }
}

export function assertFlowSessionAvailableFor(requester: 'extension_bridge' | 'video_queue'): void {
  const state = inspectFlowSessionArbitration()
  if (state.owner === 'none' || state.owner === requester) return
  throw new Error(
    state.reason ?? 'A sessão do Google Flow já está sendo utilizada por outro módulo do Atlas.',
  )
}

/**
 * Reserva atômica com TTL para eliminar janela TOCTOU entre checagem de disponibilidade
 * e início efetivo de operação concorrente no mesmo perfil Chrome do Google Flow.
 */
export function acquireFlowSessionLease(
  requester: 'extension_bridge' | 'video_queue',
  ttlMs = DEFAULT_LEASE_TTL_MS,
): { leaseId: string; release: () => void } {
  assertFlowSessionAvailableFor(requester)
  const now = Date.now()
  pruneExpiredLease(now)
  const holderId = randomUUID()
  if (activeLease && activeLease.owner === requester) {
    activeLease.expiresAtMs = Math.max(activeLease.expiresAtMs, now + Math.max(1000, ttlMs))
    activeLease.holders.add(holderId)
    const currentId = activeLease.leaseId
    return {
      leaseId: currentId,
      release: () => releaseFlowSessionHolder(currentId, holderId),
    }
  }
  const leaseId = randomUUID()
  activeLease = {
    leaseId,
    owner: requester,
    expiresAtMs: now + Math.max(1000, ttlMs),
    holders: new Set([holderId]),
  }
  return {
    leaseId,
    release: () => releaseFlowSessionHolder(leaseId, holderId),
  }
}

/**
 * Renova a reserva da sessão durante polling (sem criar novo portador). Se não houver reserva ativa do mesmo
 * dono, cria uma reserva somente por TTL, que expira sozinha.
 */
export function renewFlowSessionLease(
  requester: 'extension_bridge' | 'video_queue',
  ttlMs = DEFAULT_LEASE_TTL_MS,
): void {
  assertFlowSessionAvailableFor(requester)
  const now = Date.now()
  pruneExpiredLease(now)
  if (activeLease && activeLease.owner === requester) {
    activeLease.expiresAtMs = Math.max(activeLease.expiresAtMs, now + Math.max(1000, ttlMs))
    return
  }
  activeLease = { leaseId: randomUUID(), owner: requester, expiresAtMs: now + Math.max(1000, ttlMs), holders: new Set() }
}

/** Libera apenas um portador; a sessão continua reservada enquanto outros portadores do mesmo dono existirem. */
function releaseFlowSessionHolder(leaseId: string, holderId: string): boolean {
  pruneExpiredLease()
  if (!activeLease || activeLease.leaseId !== leaseId) return false
  activeLease.holders.delete(holderId)
  if (activeLease.holders.size === 0) activeLease = null
  return true
}

export function releaseFlowSessionLease(leaseId: string): boolean {
  pruneExpiredLease()
  if (!activeLease || activeLease.leaseId !== leaseId) return false
  activeLease = null
  return true
}
