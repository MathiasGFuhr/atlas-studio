/**
 * Runtime do razão de créditos reais do Flow: persistência em JSON, amostrador do saldo real e a trava de crédito
 * usada pelo `FlowDispatchGovernor` (prova de custo por produção sem a espera serial de ~90 s por job).
 *
 * Ligação esperada na inicialização do processo principal (uma vez):
 *   const credit = createFlowCreditGateRuntime({ storePath, readBalance: () => provider.getCredits(true).then(toSample) })
 *   credit.start(); getSharedFlowDispatchGovernor().setCreditGate(credit.gate)
 * e, por produção, `credit.setBudget(runId, créditosAutorizados)` (0 = só gratuito comprovado).
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { FlowCreditLedger, type FlowCreditLedgerState, type SubmitDecision } from '../../../shared/flowCreditLedger'
import type { FlowCostKey } from '../../../shared/flowRealCostGuard'
import type { FlowCreditGate } from './FlowDispatchGovernor'

export type FlowBalanceSample = { balance: number; readAtMs: number }

export type FlowCreditAttribution = { jobId: string; runId: string; amount: number; atMs: number }

export type FlowCreditGateRuntimeOptions = {
  storePath: string
  /** Saldo REAL do painel do Flow (FlowPilot `GET /credits?flow=1` → `flowBalance`). `null` = ilegível. */
  readBalance: () => Promise<FlowBalanceSample | null>
  /** Período com gerações em voo ou aguardando débito. */
  activePeriodMs?: number
  /** Período ocioso (detecta débitos sem job, ex.: uso manual da conta). */
  idlePeriodMs?: number
  now?: () => number
  onAttributed?: (a: FlowCreditAttribution) => void
  onUnattributed?: (amount: number, atMs: number) => void
}

export interface FlowCreditGateRuntime {
  readonly gate: FlowCreditGate
  start(): void
  stop(): void
  /** Uma leitura imediata (também usada antes do primeiro envio). */
  sampleNow(): Promise<void>
  setBudget(runId: string, authorizedCredits: number): void
  canSubmit(runId: string, costKey: FlowCostKey): SubmitDecision
  acknowledgeUnattributed(): void
  snapshot(): FlowCreditLedgerState
}

function loadState(storePath: string): FlowCreditLedgerState | undefined {
  if (!existsSync(storePath)) return undefined
  const parsed = JSON.parse(readFileSync(storePath, 'utf8')) as FlowCreditLedgerState
  if (parsed?.version !== 1 || !Array.isArray(parsed.jobs)) throw new Error(`Razão de créditos inválido em ${storePath}`)
  return parsed
}

export function createFlowCreditGateRuntime(opts: FlowCreditGateRuntimeOptions): FlowCreditGateRuntime {
  const now = opts.now ?? Date.now
  const activePeriodMs = opts.activePeriodMs ?? 15_000
  const idlePeriodMs = opts.idlePeriodMs ?? 60_000
  // Arquivo corrompido NÃO vira razão vazio silenciosamente: o erro sobe e a trava não é ligada.
  const ledger = new FlowCreditLedger(loadState(opts.storePath))
  let timer: ReturnType<typeof setTimeout> | null = null
  let lastReadAtMs = ledger.snapshot().lastBalance?.atMs ?? 0
  // Leituras em série: um pedido feito durante outra leitura gera uma NOVA leitura depois dela (nunca reaproveita
  // o resultado antigo, que perderia um débito que acabou de chegar).
  let sampleChain: Promise<void> = Promise.resolve()

  const persist = () => {
    mkdirSync(path.dirname(opts.storePath), { recursive: true })
    const tmp = `${opts.storePath}.tmp`
    ledger.compact(now())
    writeFileSync(tmp, JSON.stringify(ledger.snapshot()))
    renameSync(tmp, opts.storePath)
  }

  const sampleOnce = async () => {
    let sample: FlowBalanceSample | null = null
    try {
      sample = await opts.readBalance()
    } catch {
      sample = null
    }
    // Leitura repetida do cache do FlowPilot (mesmo `readAt`) não é uma amostra nova.
    if (!sample || !Number.isFinite(sample.balance) || sample.readAtMs <= lastReadAtMs) return
    lastReadAtMs = sample.readAtMs
    const r = ledger.recordBalance({ atMs: sample.readAtMs, balance: sample.balance })
    persist()
    for (const a of r.attributed) opts.onAttributed?.({ ...a, atMs: sample.readAtMs })
    if (r.unattributed > 0) opts.onUnattributed?.(r.unattributed, sample.readAtMs)
  }

  const sampleNow = () => {
    const next = sampleChain.then(sampleOnce, sampleOnce)
    sampleChain = next.catch(() => undefined)
    return next
  }

  const loop = () => {
    timer = setTimeout(
      () => {
        void sampleNow().finally(() => {
          if (timer) loop()
        })
      },
      ledger.openJobs() > 0 ? activePeriodMs : idlePeriodMs,
    )
    ;(timer as { unref?: () => void }).unref?.()
  }

  const gate: FlowCreditGate = {
    canSubmit: (runId, costKey) => {
      const d = ledger.canSubmit(runId, costKey)
      return d.ok ? { ok: true } : { ok: false, reason: d.reason, detail: d.detail }
    },
    recordSubmit: (input) => {
      ledger.recordSubmit(input)
      persist()
    },
    recordFinish: (input) => {
      ledger.recordFinish(input)
      persist()
      // Débito costuma chegar segundos/minutos depois: antecipa a próxima leitura.
      void sampleNow()
    },
  }

  return {
    gate,
    start() {
      if (timer) return
      void sampleNow()
      loop()
    },
    stop() {
      if (timer) clearTimeout(timer)
      timer = null
    },
    sampleNow,
    setBudget(runId, authorizedCredits) {
      ledger.setBudget(runId, authorizedCredits)
      persist()
    },
    canSubmit: (runId, costKey) => ledger.canSubmit(runId, costKey),
    acknowledgeUnattributed() {
      ledger.acknowledgeUnattributed()
      persist()
    },
    snapshot: () => ledger.snapshot(),
  }
}
