/**
 * Instrumentação leve de performance para o módulo Atlas Flow.
 * Ativada apenas por flag explícita (`ATLAS_FLOW_PERF=1` no main ou `atlas:flowPerf=1` no renderer)
 * para medir latência e contagens sem registrar prompts, caminhos sensíveis ou tokens.
 */

export function isFlowPerfEnabled(): boolean {
  try {
    if (typeof process !== 'undefined' && process.env?.ATLAS_FLOW_PERF === '1') {
      return true
    }
  } catch {
    /* ignore */
  }
  try {
    const maybeWin = globalThis as unknown as {
      localStorage?: { getItem(key: string): string | null }
    }
    if (maybeWin.localStorage?.getItem('atlas:flowPerf') === '1') {
      return true
    }
  } catch {
    /* ignore */
  }
  return false
}

export function startFlowPerfTimer(name: string): () => number {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now()
  return () => {
    const elapsed = (typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0
    if (isFlowPerfEnabled()) {
      console.info(`[flow-perf] ${name} ${elapsed.toFixed(1)}ms`)
    }
    return elapsed
  }
}

export function recordFlowPerfEvent(name: string, durationMs: number, meta?: Record<string, number | string | boolean>): void {
  if (!isFlowPerfEnabled()) return
  const safeMeta = meta ? ` ${JSON.stringify(meta)}` : ''
  console.info(`[flow-perf] ${name} ${durationMs.toFixed(1)}ms${safeMeta}`)
}
