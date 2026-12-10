import { describe, expect, it } from 'vitest'
import { FlowDispatchAbortedError, FlowDispatchGovernor, flowTargetKey } from './FlowDispatchGovernor'
import { classifyFlowError, computeFlowRetryDelayMs, extractFlowErrorCode } from './flowErrorTaxonomy'

function makeClock(start = 1_000_000) {
  let t = start
  const timers: Array<{ at: number; fn: () => void }> = []
  return {
    now: () => t,
    setTimer: (fn: () => void, ms: number) => {
      timers.push({ at: t + ms, fn })
      return null
    },
    advance(ms: number) {
      t += ms
      const due = timers.filter((x) => x.at <= t)
      for (const d of due) timers.splice(timers.indexOf(d), 1)
      for (const d of due) d.fn()
    },
  }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

describe('FlowDispatchGovernor', () => {
  it('starts at capacity 1 and only grows after consecutive stable successes', async () => {
    const clock = makeClock()
    const g = new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 2, successesToGrow: 2, now: clock.now, setTimer: clock.setTimer })
    expect(g.getCapacity()).toBe(1)
    for (let i = 0; i < 2; i += 1) {
      const lease = await g.acquire({ runId: 'r1', kind: 'image', priority: 'batch', targetKey: `k${i}` })
      lease.release({ ok: true })
    }
    expect(g.getCapacity()).toBe(2)
  })

  it('shrinks to minimum and cools the provider down on rate limit, without rejecting waiters', async () => {
    const clock = makeClock()
    const g = new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 2, initialCapacity: 2, now: clock.now, setTimer: clock.setTimer })
    const a = await g.acquire({ runId: 'r1', kind: 'image', priority: 'batch', targetKey: 'a' })
    a.release({ ok: false, category: 'rate_limit' })
    expect(g.getCapacity()).toBe(1)
    let granted = false
    void g.acquire({ runId: 'r2', kind: 'image', priority: 'batch', targetKey: 'b' }).then(() => {
      granted = true
    })
    await flush()
    expect(granted).toBe(false)
    expect(g.getSnapshot().providerCooldownReason).toBe('rate_limit')
    clock.advance(91_000)
    await flush()
    expect(granted).toBe(true)
  })

  it('respeita capacidade reportada, recua com sessão ocupada e só cresce após sucessos', async () => {
    const g = new FlowDispatchGovernor({ maxCapacity: 3, successesToGrow: 2 })
    const request = { runId: 'r', kind: 'image', priority: 'batch', targetKey: 'image' } as const
    g.syncProviderReportedCapacity(8)
    expect(g.getCapacity()).toBe(3)
    ;(await g.acquire(request)).release({ ok: false, category: 'session_busy' })
    g.syncProviderReportedCapacity(3)
    expect(g.getCapacity()).toBe(1)
    for (let i = 0; i < 4; i++) (await g.acquire(request)).release({ ok: true })
    expect(g.getCapacity()).toBe(3)
    g.syncProviderReportedCapacity(1)
    for (let i = 0; i < 4; i++) (await g.acquire(request)).release({ ok: true })
    expect(g.getCapacity()).toBe(1)
  })

  it('manual priority goes ahead of batch work without cancelling the batch (rule 18)', async () => {
    const g = new FlowDispatchGovernor({ maxCapacity: 1 })
    const first = await g.acquire({ runId: 'r1', kind: 'image', priority: 'batch', targetKey: 'b1' })
    const order: string[] = []
    const pBatch = g.acquire({ runId: 'r1', kind: 'image', priority: 'batch', targetKey: 'b2' }).then((l) => {
      order.push('batch')
      return l
    })
    const pManual = g.acquire({ runId: 'r1', kind: 'image', priority: 'manual', targetKey: 'm1' }).then((l) => {
      order.push('manual')
      return l
    })
    first.release({ ok: true })
    const m = await pManual
    m.release({ ok: true })
    const b = await pBatch
    b.release({ ok: true })
    expect(order).toEqual(['manual', 'batch'])
  })

  it('aging prevents starvation of batch work under a stream of manual requests', async () => {
    const clock = makeClock()
    const g = new FlowDispatchGovernor({ maxCapacity: 1, agingStepMs: 60_000, now: clock.now, setTimer: clock.setTimer })
    let lease = await g.acquire({ runId: 'r1', kind: 'image', priority: 'manual', targetKey: 'm0' })
    let batchGranted = false
    void g.acquire({ runId: 'r2', kind: 'image', priority: 'batch', targetKey: 'b' }).then((l) => {
      batchGranted = true
      l.release({ ok: true })
    })
    for (let i = 1; i <= 5 && !batchGranted; i += 1) {
      const next = g.acquire({ runId: 'r1', kind: 'image', priority: 'manual', targetKey: `m${i}` })
      clock.advance(70_000)
      lease.release({ ok: true })
      await flush()
      if (batchGranted) break
      lease = await next
    }
    expect(batchGranted).toBe(true)
  })

  it('round-robins fairly between productions with the same priority', async () => {
    const g = new FlowDispatchGovernor({ maxCapacity: 1 })
    const hold = await g.acquire({ runId: 'x', kind: 'image', priority: 'batch', targetKey: 'h' })
    const order: string[] = []
    const ps = [
      g.acquire({ runId: 'A', kind: 'image', priority: 'batch', targetKey: 'a1' }),
      g.acquire({ runId: 'A', kind: 'image', priority: 'batch', targetKey: 'a2' }),
      g.acquire({ runId: 'B', kind: 'image', priority: 'batch', targetKey: 'b1' }),
    ]
    ps.forEach((p) =>
      void p.then((l) => {
        order.push(l.targetKey)
        setTimeout(() => l.release({ ok: true }), 0)
      }),
    )
    hold.release({ ok: true })
    await Promise.all(ps)
    await flush()
    expect(order[0]).toBe('a1')
    expect(order[1]).toBe('b1')
    expect(order[2]).toBe('a2')
  })

  it('holds a Veo video while images are ready, then releases it (rule 13 / test 12)', async () => {
    const clock = makeClock()
    const g = new FlowDispatchGovernor({ maxCapacity: 1, videoAfterImages: 2, videoMaxHoldMs: 10 * 60_000, now: clock.now, setTimer: clock.setTimer })
    const hold = await g.acquire({ runId: 'A', kind: 'image', priority: 'batch', targetKey: 'h' })
    const order: string[] = []
    const video = g.acquire({ runId: 'A', kind: 'video', priority: 'batch', targetKey: 'v' })
    const img1 = g.acquire({ runId: 'B', kind: 'image', priority: 'batch', targetKey: 'i1' })
    const img2 = g.acquire({ runId: 'B', kind: 'image', priority: 'batch', targetKey: 'i2' })
    for (const p of [video, img1, img2]) {
      void p.then((l) => {
        order.push(l.targetKey)
        setTimeout(() => l.release({ ok: true }), 0)
      })
    }
    hold.release({ ok: true })
    await Promise.all([video, img1, img2])
    await flush()
    expect(order.indexOf('v')).toBeGreaterThan(order.indexOf('i1'))
    expect(order).toContain('v')
  })

  it('a paused production does not block others and its waiters resume later (test 20)', async () => {
    const g = new FlowDispatchGovernor({ maxCapacity: 1 })
    g.pauseRun('P')
    let pausedGranted = false
    const pPaused = g.acquire({ runId: 'P', kind: 'image', priority: 'manual', targetKey: 'p1' }).then((l) => {
      pausedGranted = true
      return l
    })
    const other = await g.acquire({ runId: 'Q', kind: 'image', priority: 'batch', targetKey: 'q1' })
    expect(pausedGranted).toBe(false)
    other.release({ ok: true })
    await flush()
    expect(pausedGranted).toBe(false)
    g.resumeRun('P')
    const l = await pPaused
    expect(l.runId).toBe('P')
  })

  it('never grants two concurrent dispatches for the same target', async () => {
    const g = new FlowDispatchGovernor({ maxCapacity: 2, initialCapacity: 2 })
    const a = await g.acquire({ runId: 'r', kind: 'image', priority: 'batch', targetKey: 'same' })
    let second = false
    const p = g.acquire({ runId: 'r', kind: 'image', priority: 'manual', targetKey: 'same' }).then((l) => {
      second = true
      return l
    })
    await flush()
    expect(second).toBe(false)
    expect(g.isTargetBusy('same')).toBe(true)
    a.release({ ok: true })
    ;(await p).release({ ok: true })
    expect(second).toBe(true)
  })

  it('aborted waiters are rejected with FlowDispatchAbortedError', async () => {
    const g = new FlowDispatchGovernor({ maxCapacity: 1 })
    const hold = await g.acquire({ runId: 'r', kind: 'image', priority: 'batch', targetKey: 'h' })
    const p = g.acquire({ runId: 'r', kind: 'image', priority: 'batch', targetKey: 'x' })
    expect(g.cancelWaiting('r')).toBe(1)
    await expect(p).rejects.toBeInstanceOf(FlowDispatchAbortedError)
    hold.release({ ok: true })
  })

  it('mede pico real de 3 gerações simultâneas, tempo de espera e intervalo de reposição (refill) por projeto', async () => {
    const clock = makeClock(10_000)
    const g = new FlowDispatchGovernor({ minCapacity: 1, maxCapacity: 3, initialCapacity: 3, now: clock.now, setTimer: clock.setTimer })
    const l1 = await g.acquire({ runId: 'A', kind: 'image', priority: 'batch', targetKey: 'A:1', projectLane: 'pA' })
    const l2 = await g.acquire({ runId: 'B', kind: 'image', priority: 'batch', targetKey: 'B:1', projectLane: 'pB' })
    const l3 = await g.acquire({ runId: 'C', kind: 'image', priority: 'batch', targetKey: 'C:1', projectLane: 'pC' })
    expect(g.getSnapshot().metrics.peakInFlightImage).toBe(3)
    const p4 = g.acquire({ runId: 'A', kind: 'image', priority: 'batch', targetKey: 'A:2', projectLane: 'pA' })
    clock.advance(500)
    l1.release({ ok: true })
    const l4 = await p4
    expect(l4.waitedMs).toBe(500)
    expect(g.getSnapshot().metrics.avgRefillGapMs).toBe(0)
    l2.release({ ok: true })
    l3.release({ ok: true })
    l4.release({ ok: true })
    expect(g.getSnapshot().metrics.peakInFlight).toBe(3)
  })

  it('canonical target keys are identical for batch and manual paths', () => {
    expect(flowTargetKey.reference('run1', 'ref-01')).toBe('run1:ref:ref-01')
    expect(flowTargetKey.frame('run1', 3)).toBe('run1:frame:3')
    expect(flowTargetKey.broll('run1', 3)).toBe('run1:broll:3')
  })

  it('prioriza imagens da Produção B sobre Veo Lower Priority da Produção A durante janela de reposição e libera vídeo assim que B conclui imagens (sem starvation)', async () => {
    const clock = makeClock(50_000)
    const g = new FlowDispatchGovernor({
      minCapacity: 1,
      maxCapacity: 3,
      initialCapacity: 3,
      videoAfterImages: 4,
      videoMaxHoldMs: 10 * 60_000,
      imageRefillGraceMs: 2_000,
      now: clock.now,
      setTimer: clock.setTimer,
    })

    // Produção B está na Fase de Imagens (3 pendentes); Produção A já está na Fase de Vídeos.
    g.registerRunPhase('B', 'images', 3)
    g.registerRunPhase('A', 'videos', 0)

    const bImg1 = await g.acquire({ runId: 'B', kind: 'image', priority: 'batch', targetKey: 'B:frame:1', projectLane: 'pB' })
    let aVidGranted = false
    const aVidPromise = g
      .acquire({
        runId: 'A',
        kind: 'video',
        priority: 'batch',
        targetKey: 'A:broll:1',
        projectLane: 'pA',
        isLowerPriority: true,
      })
      .then((l) => {
        aVidGranted = true
        return l
      })

    await flush()
    // Enquanto B tem imagem em voo e está na fase de imagens, vídeo Lower Priority de A aguarda.
    expect(aVidGranted).toBe(false)
    expect(g.getSnapshot().activeImagePhaseRuns).toEqual([{ runId: 'B', pendingImagesCount: 3 }])

    // B termina imagem 1 e leva 500ms (< imageRefillGraceMs=2000ms) para submeter imagem 2.
    bImg1.release({ ok: true })
    clock.advance(500)
    await flush()
    expect(aVidGranted).toBe(false)

    // B submete imagem 2 dentro da janela de reposição -> recebe slot imediatamente!
    const bImg2 = await g.acquire({ runId: 'B', kind: 'image', priority: 'batch', targetKey: 'B:frame:2', projectLane: 'pB' })
    expect(bImg2.targetKey).toBe('B:frame:2')
    expect(aVidGranted).toBe(false)
    bImg2.release({ ok: true })

    // B conclui sua fase de imagens e transita para vídeos -> vídeo da Produção A libera na hora!
    g.registerRunPhase('B', 'videos', 0)
    const aVidLease = await aVidPromise
    expect(aVidGranted).toBe(true)
    expect(aVidLease.targetKey).toBe('A:broll:1')
    aVidLease.release({ ok: true })
  })

  it('previne starvation de vídeos da Produção A mesmo com fluxo contínuo de imagens da Produção B e respeita pausa de B e prioridade manual', async () => {
    const clock = makeClock(100_000)
    const g = new FlowDispatchGovernor({
      minCapacity: 1,
      maxCapacity: 2,
      initialCapacity: 2,
      videoAfterImages: 2,
      videoMaxHoldMs: 5 * 60_000,
      imageRefillGraceMs: 2_000,
      now: clock.now,
      setTimer: clock.setTimer,
    })

    g.registerRunPhase('B', 'images', 10)
    g.registerRunPhase('A', 'videos', 0)

    const order: string[] = []
    const img1 = await g.acquire({ runId: 'B', kind: 'image', priority: 'batch', targetKey: 'B:f1', projectLane: 'pB' })
    order.push(img1.targetKey)

    const pVidA = g.acquire({ runId: 'A', kind: 'video', priority: 'batch', targetKey: 'A:v1', projectLane: 'pA', isLowerPriority: true })
    const pImg2 = g.acquire({ runId: 'B', kind: 'image', priority: 'batch', targetKey: 'B:f2', projectLane: 'pB' })
    const pImg3 = g.acquire({ runId: 'B', kind: 'image', priority: 'batch', targetKey: 'B:f3', projectLane: 'pB' })

    // Prioridade manual de vídeo fura a fila batch sem ser bloqueada por imagens de lote.
    const manualVid = await g.acquire({ runId: 'M', kind: 'video', priority: 'manual', targetKey: 'M:v1', projectLane: 'pM' })
    expect(manualVid.targetKey).toBe('M:v1')
    manualVid.release({ ok: true })

    // Libera img1 -> concede img2 (imagesSinceLastVideo chega a 2 >= videoAfterImages) -> libera vídeo A sem starvation!
    img1.release({ ok: true })
    const img2 = await pImg2
    order.push(img2.targetKey)
    img2.release({ ok: true })

    const vidA = await pVidA
    order.push(vidA.targetKey)
    vidA.release({ ok: true })

    const img3 = await pImg3
    order.push(img3.targetKey)
    img3.release({ ok: true })

    expect(order).toEqual(['B:f1', 'B:f2', 'A:v1', 'B:f3'])

    // Se B pausar, outro vídeo de A não aguarda janela de reposição de B.
    g.pauseRun('B')
    const vidA2 = await g.acquire({ runId: 'A', kind: 'video', priority: 'batch', targetKey: 'A:v2', projectLane: 'pA' })
    expect(vidA2.targetKey).toBe('A:v2')
    vidA2.release({ ok: true })
  })

  it('permite 4–5 imagens simultâneas na MESMA projectLane com reposição contínua, mantendo mesmo alvo único e vídeo exclusivo', async () => {
    const clock = makeClock(100_000)
    const g = new FlowDispatchGovernor({
      minCapacity: 1,
      maxCapacity: 5,
      initialCapacity: 1,
      now: clock.now,
      setTimer: clock.setTimer,
    })
    g.syncProviderReportedCapacity(5, 5)
    expect(g.getCapacity()).toBe(5)
    expect(g.getSameProjectImageCapacity()).toBe(5)

    // 5 frames distintos da MESMA produção e MESMO projeto Flow entram simultaneamente
    const leases = await Promise.all(
      [1, 2, 3, 4, 5].map((n) =>
        g.acquire({ runId: 'RUN-SAME', kind: 'image', priority: 'batch', targetKey: `RUN-SAME:frame:${n}`, projectLane: 'proj-1' }),
      ),
    )
    expect(g.getSnapshot().metrics.peakInFlightImage).toBe(5)
    expect(g.getSnapshot().inFlight).toHaveLength(5)

    // 6º frame entra na fila e é liberado IMEDIATAMENTE assim que o 3º termina (fila rolante sem esperar os outros 4)
    let frame6Granted = false
    const p6 = g
      .acquire({ runId: 'RUN-SAME', kind: 'image', priority: 'batch', targetKey: 'RUN-SAME:frame:6', projectLane: 'proj-1' })
      .then((l) => {
        frame6Granted = true
        return l
      })
    // Mesmo alvo duplicado (frame:1) continua estritamente bloqueado
    let dupGranted = false
    const pDup = g
      .acquire({ runId: 'RUN-SAME', kind: 'image', priority: 'manual', targetKey: 'RUN-SAME:frame:1', projectLane: 'proj-1' })
      .then((l) => {
        dupGranted = true
        return l
      })
    await flush()
    expect(frame6Granted).toBe(false)
    expect(dupGranted).toBe(false)

    clock.advance(250)
    leases[2]!.release({ ok: true })
    const l6 = await p6
    expect(frame6Granted).toBe(true)
    expect(l6.waitedMs).toBe(250)
    expect(dupGranted).toBe(false)

    // Vídeo no mesmo projectLane nunca roda junto com imagens desse projeto
    let vidGranted = false
    const pVid = g
      .acquire({ runId: 'RUN-SAME', kind: 'video', priority: 'manual', targetKey: 'RUN-SAME:broll:1', projectLane: 'proj-1' })
      .then((l) => {
        vidGranted = true
        return l
      })
    await flush()
    expect(vidGranted).toBe(false)

    // Libera todas as imagens -> duplicado do frame 1 e vídeo avançam sem overlap
    leases[0]!.release({ ok: true })
    const lDup = await pDup
    expect(dupGranted).toBe(true)
    expect(vidGranted).toBe(false)
    lDup.release({ ok: true })
    leases[1]!.release({ ok: true })
    leases[3]!.release({ ok: true })
    leases[4]!.release({ ok: true })
    l6.release({ ok: true })
    const lVid = await pVid
    expect(vidGranted).toBe(true)
    lVid.release({ ok: true })
  })

  it('deduplica rajada de 4 rate_limit simultâneos em 1 único cooldown de 30s (sem empilhar 6–12 min de silêncio)', async () => {
    const clock = makeClock(1_000_000)
    const g = new FlowDispatchGovernor({
      minCapacity: 1,
      maxCapacity: 4,
      initialCapacity: 4,
      sameProjectImageCapacity: 4,
      now: clock.now,
      setTimer: clock.setTimer,
    })
    const l1 = await g.acquire({ runId: 'A', kind: 'image', priority: 'batch', targetKey: 'A:1', projectLane: 'p1' })
    const l2 = await g.acquire({ runId: 'A', kind: 'image', priority: 'batch', targetKey: 'A:2', projectLane: 'p1' })
    const l3 = await g.acquire({ runId: 'A', kind: 'image', priority: 'batch', targetKey: 'A:3', projectLane: 'p1' })
    const l4 = await g.acquire({ runId: 'A', kind: 'image', priority: 'batch', targetKey: 'A:4', projectLane: 'p1' })
    l1.release({ ok: false, category: 'rate_limit' })
    const firstCooldownUntil = g.getSnapshot().providerCooldownUntilMs!
    expect(firstCooldownUntil - clock.now()).toBe(30_000)
    // Outros 3 jobs da MESMA rajada falham 5s depois — NÃO devem multiplicar streak para 60s/120s/240s!
    clock.advance(5_000)
    l2.release({ ok: false, category: 'rate_limit' })
    l3.release({ ok: false, category: 'rate_limit' })
    l4.release({ ok: false, category: 'rate_limit' })
    expect(g.getSnapshot().providerCooldownUntilMs).toBe(firstCooldownUntil)
    let resumed = false
    const nextP = g.acquire({ runId: 'A', kind: 'image', priority: 'batch', targetKey: 'A:5', projectLane: 'p1' }).then((l) => {
      resumed = true
      return l
    })
    await flush()
    expect(resumed).toBe(false)
    clock.advance(25_100)
    await flush()
    expect(resumed).toBe(true)
    ;(await nextP).release({ ok: true })
  })
})

describe('flowErrorTaxonomy', () => {
  it('maps session busy / rate limit / timeouts / permanent restrictions', () => {
    expect(classifyFlowError({ code: 'FLOW_SESSION_BUSY' })).toMatchObject({ category: 'session_busy', infrastructure: true, consumesArtisticAttempt: false })
    expect(classifyFlowError({ providerErrorCode: 'rate_limited' })).toMatchObject({ category: 'rate_limit', scope: 'provider' })
    expect(classifyFlowError({ code: 'FLOWPILOT_POLL_TIMEOUT' })).toMatchObject({ category: 'remote_result_uncertain', requiresReconciliation: true })
    expect(classifyFlowError({ code: 'FREE_MODALITY_BECAME_PAID' })).toMatchObject({ permanent: true })
    expect(classifyFlowError({ code: 'FLOW_SESSION_NOT_AUTHENTICATED' })).toMatchObject({ category: 'auth_error', permanent: true })
    expect(classifyFlowError({ code: 'QC_EVALUATOR_FAILED' })).toMatchObject({ consumesArtisticAttempt: false, infrastructure: true })
    expect(classifyFlowError({ code: 'QC_REJECTED' })).toMatchObject({ consumesArtisticAttempt: true })
  })

  it('falls back to message heuristics and code extraction', () => {
    expect(extractFlowErrorCode('[FLOW_RATE_LIMITED] x')).toBe('FLOW_RATE_LIMITED')
    expect(extractFlowErrorCode('FLOW_SESSION_BUSY: y')).toBe('FLOW_SESSION_BUSY')
    expect(classifyFlowError({ message: 'HTTP 409: A job is using Flow right now' }).category).toBe('session_busy')
    expect(classifyFlowError({ message: 'Request failed: 429 Too Many Requests' }).category).toBe('rate_limit')
    expect(classifyFlowError({ message: 'fetch failed ECONNREFUSED' }).category).toBe('connection_failure')
    expect(classifyFlowError({ message: 'algo inesperado' }).category).toBe('unknown')
  })

  it('backoff is exponential, capped and jittered', () => {
    const mid = () => 0.5
    expect(computeFlowRetryDelayMs('session_busy', 1, mid)).toBe(10_000)
    expect(computeFlowRetryDelayMs('session_busy', 2, mid)).toBe(20_000)
    expect(computeFlowRetryDelayMs('session_busy', 20, mid)).toBe(90_000)
    expect(computeFlowRetryDelayMs('rate_limit', 1, () => 1)).toBeLessThanOrEqual(15 * 60_000)
    expect(computeFlowRetryDelayMs('rate_limit', 1, () => 0)).toBeGreaterThanOrEqual(72_000)
  })
})
