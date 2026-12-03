/**
 * Coordenação de sessão do FlowPilot entre TODAS as produções e perfis do Atlas.
 *
 * O FlowPilot (127.0.0.1:47820) é um único serviço com fila interna serial: `POST /jobs` sempre enfileira,
 * mas `/selftest`, `/doctor` e `/models` respondem `job_running` enquanto qualquer job roda — inclusive jobs de
 * outra produção ou de outro perfil (produção x Beta). Antes, o Atlas tratava essa resposta como falha
 * (FLOW_SESSION_BUSY) e consumia a tentativa da referência.
 *
 * Este portão consulta o próprio FlowPilot (`GET /jobs`) e AGUARDA a sessão ficar ociosa antes das verificações
 * prévias, sem consumir tentativas de geração. Como a fonte de verdade é o serviço compartilhado, a coordenação
 * vale entre processos/perfis. Dentro do processo, `withFlowPilotPreflightLock` serializa "verificar + enviar"
 * para que duas filas do Atlas não disputem a mesma janela ociosa.
 */

export interface FlowPilotJobListerLike {
  listJobs(filter?: { status?: string; limit?: number }): Promise<Array<{ externalJobId: string; status: string }>>
}

export interface FlowPilotIdleWaitInfo {
  runningJobs: number
  queuedJobs: number
  waitedMs: number
  lastError: string | null
}

export interface FlowPilotIdleResult {
  idle: boolean
  waitedMs: number
  checks: number
  lastBusy: { runningJobs: number; queuedJobs: number }
  lastError: string | null
}

export const FLOWPILOT_IDLE_DEFAULT_MAX_WAIT_MS = Number.POSITIVE_INFINITY
export const FLOWPILOT_IDLE_DEFAULT_POLL_MS = 5_000

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

export async function waitForFlowPilotIdle(opts: {
  provider: FlowPilotJobListerLike
  maxWaitMs?: number
  pollMs?: number
  /** Jobs do próprio chamador (ex.: reconciliação do mesmo request) que não contam como ocupação. */
  ignoreJobIds?: string[]
  onWaiting?: (info: FlowPilotIdleWaitInfo) => void | Promise<void>
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}): Promise<FlowPilotIdleResult> {
  const sleep = opts.sleep ?? defaultSleep
  const now = opts.now ?? Date.now
  const maxWaitMs =
    opts.maxWaitMs === undefined ? FLOWPILOT_IDLE_DEFAULT_MAX_WAIT_MS : Math.max(0, opts.maxWaitMs)
  const pollMs = Math.max(250, opts.pollMs ?? FLOWPILOT_IDLE_DEFAULT_POLL_MS)
  const ignore = new Set(opts.ignoreJobIds ?? [])
  const started = now()
  let checks = 0
  let lastBusy = { runningJobs: 0, queuedJobs: 0 }
  let lastError: string | null = null

  for (;;) {
    checks += 1
    let busy = true
    try {
      const jobs = (await opts.provider.listJobs({ limit: 100 })).filter((j) => !ignore.has(j.externalJobId))
      const runningJobs = jobs.filter((j) => j.status === 'running').length
      const queuedJobs = jobs.filter((j) => j.status === 'queued').length
      lastBusy = { runningJobs, queuedJobs }
      lastError = null
      busy = runningJobs + queuedJobs > 0
    } catch (error) {
      // Falha transitória de transporte: não presume ocioso; aguarda e consulta de novo.
      lastError = error instanceof Error ? error.message : String(error)
    }
    const waitedMs = now() - started
    if (!busy) return { idle: true, waitedMs, checks, lastBusy, lastError }
    if (waitedMs >= maxWaitMs) return { idle: false, waitedMs, checks, lastBusy, lastError }
    try {
      await opts.onWaiting?.({ ...lastBusy, waitedMs, lastError })
    } catch {
      /* callback de progresso nunca interrompe a espera */
    }
    const nextSleepMs = Number.isFinite(maxWaitMs)
      ? Math.min(pollMs, Math.max(250, maxWaitMs - waitedMs))
      : pollMs
    await sleep(nextSleepMs)
  }
}

let preflightTail: Promise<void> = Promise.resolve()

/** Serializa, dentro do processo, a janela "aguardar ocioso → verificar → enviar ao FlowPilot". */
export function withFlowPilotPreflightLock<T>(fn: () => Promise<T>): Promise<T> {
  const run = preflightTail.then(fn, fn)
  preflightTail = run.then(
    () => undefined,
    () => undefined,
  )
  return run
}

/** Códigos de falha de INFRAESTRUTURA do Flow/FlowPilot: nunca representam reprovação artística. */
export const FLOW_TRANSIENT_INFRA_ERROR_CODES = new Set([
  'FLOW_SESSION_BUSY',
  'FLOW_SELFTEST_TRANSIENT_ERROR',
  'FLOWPILOT_SERVICE_UNAVAILABLE',
  'FLOWPILOT_POLL_TIMEOUT',
  'POLL_TIMEOUT',
  'SUBMIT_TRANSPORT_TIMEOUT',
  'FLOW_TRANSPORT_ERROR',
  'MODELS_NOT_READY_TRANSIENT',
])

export function isFlowTransientInfraError(code: string | null | undefined): boolean {
  return Boolean(code && FLOW_TRANSIENT_INFRA_ERROR_CODES.has(code))
}

/** Validade de um selftest DOM aprovado (por versão do FlowPilot + revisão de compatibilidade ativa). */
export const FLOW_SELFTEST_PASS_TTL_MS = 30 * 60_000
const selftestPasses = new Map<string, number>()

export function markFlowSelftestPass(key: string, at = Date.now()): void {
  selftestPasses.set(key, at)
}

export function isFlowSelftestPassCached(key: string, now = Date.now()): boolean {
  const at = selftestPasses.get(key)
  return at != null && now - at < FLOW_SELFTEST_PASS_TTL_MS
}

/** Invalida o cache (ex.: após falha real de seletor em uma geração). */
export function invalidateFlowSelftestCache(): void {
  selftestPasses.clear()
}

/**
 * Falhas de infraestrutura ocorridas ANTES do envio ao Google Flow (nada gerado, nada cobrado).
 * Podem ser repetidas com segurança sem consumir tentativas. Falhas pós-envio (timeouts de polling/transporte)
 * seguem a reconciliação remota existente para nunca duplicar cobrança.
 */
export const FLOW_PRE_DISPATCH_TRANSIENT_CODES = new Set([
  'FLOW_SESSION_BUSY',
  'FLOW_SELFTEST_TRANSIENT_ERROR',
  'FLOWPILOT_SERVICE_UNAVAILABLE',
  'FLOW_CHROME_SESSION_BUSY',
  'MODELS_NOT_READY_TRANSIENT',
])

export function isFlowPreDispatchTransientError(code: string | null | undefined): boolean {
  return Boolean(code && FLOW_PRE_DISPATCH_TRANSIENT_CODES.has(code))
}

/** Sem limite absoluto de espera por um job enfileirado no FlowPilot. */
export const FLOWPILOT_QUEUED_HARD_CAP_MS = Number.POSITIVE_INFINITY

/**
 * O FlowPilot é compartilhado entre produções e perfis: só pode ser reiniciado automaticamente quando
 * está comprovadamente ocioso (GET /jobs respondeu e não há job em execução nem na fila).
 * Erro de consulta = não comprovado = não reinicia.
 */
export async function isFlowPilotProvablyIdle(provider: Partial<FlowPilotJobListerLike> | null | undefined): Promise<boolean> {
  if (!provider?.listJobs) return false
  try {
    const jobs = await provider.listJobs({ limit: 100 })
    return !jobs.some((j) => j.status === 'running' || j.status === 'queued')
  } catch {
    return false
  }
}
