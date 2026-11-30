import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computeProductionCostForecast } from '../../../shared/aiStudio/flowAccountCapabilities'
import {
  FlowAccountCapabilitiesService,
  type FlowAccountProbeProvider,
} from './FlowAccountCapabilitiesService'
import type { FlowProviderCapabilities } from '../flow/video/FlowProvider'
import { isFlowAccountSnapshotUsableForGeneration } from './AiStudioProductionOrchestrator'

function makeVerifiedCapabilities(opts?: {
  balance?: number
  profileDir?: string
  freeImage?: boolean
  lowerPriorityFree?: boolean
}): FlowProviderCapabilities {
  const balance = opts?.balance ?? 12_314
  const freeImg = opts?.freeImage ?? true
  const lpFree = opts?.lowerPriorityFree ?? true
  return {
    providerId: 'flowpilot_http',
    providerName: 'FlowPilot Local HTTP',
    connected: true,
    authenticated: true,
    chromeRunning: true,
    flowPilotVersion: '0.1.5',
    profileDir: opts?.profileDir ?? 'C:\\Users\\Test\\AppData\\Roaming\\FlowPilot\\chrome-profile',
    acceptUploadRights: true,
    busyWithRunningJob: false,
    limits: {
      maxConcurrency: 1,
      maxReferenceImages: 10,
      maxOutputsPerJob: 4,
      maxCreditsPerJob: 200,
    },
    credits: {
      flowBalance: {
        credits: balance,
        readAt: new Date().toISOString(),
        source: 'chrome_flow_ui',
      },
      monthTotal: 0,
      monthlyLimit: 5000,
      remaining: 5000,
    },
    image: {
      supported: true,
      models: [
        {
          id: 'Nano Banana Pro',
          label: 'Nano Banana Pro',
          supportsImage: true,
          supportsVideo: false,
          aspectRatios: ['16:9', '9:16', '1:1'],
          credits: freeImg ? 0 : 5,
          discoveredFromProvider: true,
        },
        {
          id: 'Nano Banana 2.1',
          label: 'Nano Banana 2.1',
          supportsImage: true,
          supportsVideo: false,
          aspectRatios: ['16:9', '9:16', '1:1'],
          credits: freeImg ? 0 : 2,
          discoveredFromProvider: true,
        },
      ],
      discoveredModels: [
        {
          id: 'Nano Banana Pro',
          label: 'Nano Banana Pro',
          supportsImage: true,
          supportsVideo: false,
          aspectRatios: ['16:9', '9:16', '1:1'],
          credits: freeImg ? 0 : 5,
          discoveredFromProvider: true,
        },
        {
          id: 'Nano Banana 2.1',
          label: 'Nano Banana 2.1',
          supportsImage: true,
          supportsVideo: false,
          aspectRatios: ['16:9', '9:16', '1:1'],
          credits: freeImg ? 0 : 2,
          discoveredFromProvider: true,
        },
      ],
      aspectRatios: ['16:9', '9:16', '1:1'],
      counts: [1, 2, 4],
    },
    imageToVideo: {
      supported: true,
      models: [
        {
          id: 'Veo 3.1 - Fast [Lower Priority]',
          label: 'Veo 3.1 - Fast [Lower Priority]',
          supportsImage: false,
          supportsVideo: true,
          durations: [8],
          credits: lpFree ? 0 : 20,
          discoveredFromProvider: true,
        },
        {
          id: 'Veo 3.1 - Fast',
          label: 'Veo 3.1 - Fast',
          supportsImage: false,
          supportsVideo: true,
          durations: [8],
          credits: 20,
          discoveredFromProvider: true,
        },
        {
          id: 'Veo 3.1 - Omni',
          label: 'Veo 3.1 - Omni',
          supportsImage: false,
          supportsVideo: true,
          durations: [8],
          credits: 50,
          discoveredFromProvider: true,
        },
      ],
      discoveredModels: [
        {
          id: 'Veo 3.1 - Fast [Lower Priority]',
          label: 'Veo 3.1 - Fast [Lower Priority]',
          supportsImage: false,
          supportsVideo: true,
          durations: [8],
          credits: lpFree ? 0 : 20,
          discoveredFromProvider: true,
        },
        {
          id: 'Veo 3.1 - Fast',
          label: 'Veo 3.1 - Fast',
          supportsImage: false,
          supportsVideo: true,
          durations: [8],
          credits: 20,
          discoveredFromProvider: true,
        },
        {
          id: 'Veo 3.1 - Omni',
          label: 'Veo 3.1 - Omni',
          supportsImage: false,
          supportsVideo: true,
          durations: [8],
          credits: 50,
          discoveredFromProvider: true,
        },
      ],
      durations: [8],
    },
    directVideo: {
      supported: true,
      models: [
        {
          id: 'Veo 3.1 - Fast [Lower Priority]',
          label: 'Veo 3.1 - Fast [Lower Priority]',
          supportsImage: false,
          supportsVideo: true,
          durations: [8],
          credits: lpFree ? 0 : 20,
          discoveredFromProvider: true,
        },
        {
          id: 'Veo 3.1 - Omni',
          label: 'Veo 3.1 - Omni',
          supportsImage: false,
          supportsVideo: true,
          durations: [8],
          credits: 50,
          discoveredFromProvider: true,
        },
      ],
      discoveredModels: [
        {
          id: 'Veo 3.1 - Fast [Lower Priority]',
          label: 'Veo 3.1 - Fast [Lower Priority]',
          supportsImage: false,
          supportsVideo: true,
          durations: [8],
          credits: lpFree ? 0 : 20,
          discoveredFromProvider: true,
        },
        {
          id: 'Veo 3.1 - Omni',
          label: 'Veo 3.1 - Omni',
          supportsImage: false,
          supportsVideo: true,
          durations: [8],
          credits: 50,
          discoveredFromProvider: true,
        },
      ],
      durations: [8],
    },
    referenceVideo: { supported: true, maxReferences: 10 },
    projects: [],
  }
}

describe('FlowAccountCapabilitiesService — Estabilidade, Cache Persistente, Deduplicação e Fail-Closed Pré-Geração', () => {
  let tmpDir: string
  let cacheFilePath: string

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-flow-caps-stability-'))
    cacheFilePath = path.join(tmpDir, 'flow-account-capabilities.json')
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('1. Deduplica 5 chamadas simultâneas (single-flight), executa probes estritamente sequenciais e evita /doctor desnecessário', async () => {
    let activeCalls = 0
    let maxConcurrentCalls = 0
    let healthCalls = 0
    let capsCalls = 0
    let doctorCalls = 0
    let creditsCalls = 0

    const track = async <T>(fn: () => Promise<T>): Promise<T> => {
      activeCalls += 1
      maxConcurrentCalls = Math.max(maxConcurrentCalls, activeCalls)
      try {
        await new Promise((r) => setTimeout(r, 20))
        return await fn()
      } finally {
        activeCalls -= 1
      }
    }

    const provider: FlowAccountProbeProvider = {
      getHealth: () =>
        track(async () => {
          healthCalls += 1
          return { ok: true, version: '0.1.5' }
        }),
      capabilities: () =>
        track(async () => {
          capsCalls += 1
          return makeVerifiedCapabilities({ balance: 12_404 })
        }),
      getCredits: () =>
        track(async () => {
          creditsCalls += 1
          return makeVerifiedCapabilities({ balance: 12_404 }).credits!
        }),
      runDoctor: () =>
        track(async () => {
          doctorCalls += 1
          return {
            chromeRunning: true,
            connected: true,
            signedIn: true,
            profileDir: 'C:\\ProfileA',
            message: 'OK',
          }
        }),
    }

    const service = new FlowAccountCapabilitiesService({
      getInjectedProvider: () => provider,
      cacheFilePath,
      persistCache: true,
    })

    // 5 abas / serviços consultando simultaneamente
    const results = await Promise.all([
      service.getCapabilities({ trigger: 'startup', forceRefresh: false }),
      service.getCapabilities({ trigger: 'health_check', forceRefresh: false }),
      service.getCapabilities({ trigger: 'manual_refresh', forceRefresh: false }),
      service.getCapabilities({ trigger: 'health_check', forceRefresh: false }),
      service.getCapabilities({ trigger: 'manual_refresh', forceRefresh: false }),
    ])

    expect(maxConcurrentCalls).toBe(1)
    expect(healthCalls).toBe(1)
    expect(capsCalls).toBe(1)
    // Como capabilities() já trouxe saldo e modelos vivos, não desperdiça /credits nem /doctor (evita 15-60s)!
    expect(creditsCalls).toBe(0)
    expect(doctorCalls).toBe(0)

    for (const snap of results) {
      expect(snap.connected).toBe(true)
      expect(snap.authenticated).toBe(true)
      expect(snap.discoveredLive).toBe(true)
      expect(snap.flowBalanceCredits).toBe(12_404)
      expect(snap.benefits.lowerPriorityAvailable).toBe(true)
      expect(snap.benefits.omniAvailable).toBe(true)
      expect(snap.lastVerifiedAt).toBeTruthy()
      expect(snap.sourceStatus).toBe('live')
    }
  })

  it('2. Persiste cache verificado em disco e restaura instantaneamente após reinício simulado do Atlas', async () => {
    const providerA: FlowAccountProbeProvider = {
      getHealth: async () => ({ ok: true, version: '0.1.5' }),
      capabilities: async () => makeVerifiedCapabilities({ balance: 12_314 }),
    }

    const service1 = new FlowAccountCapabilitiesService({
      getInjectedProvider: () => providerA,
      cacheFilePath,
      persistCache: true,
    })

    const liveSnap = await service1.getCapabilities({ trigger: 'startup', forceRefresh: false })
    expect(liveSnap.flowBalanceCredits).toBe(12_314)
    expect(fs.existsSync(cacheFilePath)).toBe(true)

    // Simula novo boot do Atlas: nova instância com o mesmo arquivo de cache (e FlowPilot ainda não consultado)
    let provider2Calls = 0
    const providerB: FlowAccountProbeProvider = {
      getHealth: async () => {
        provider2Calls += 1
        return { ok: true, version: '0.1.5' }
      },
      capabilities: async () => {
        provider2Calls += 1
        return makeVerifiedCapabilities({ balance: 12_314 })
      },
    }

    const service2 = new FlowAccountCapabilitiesService({
      getInjectedProvider: () => providerB,
      cacheFilePath,
      persistCache: true,
      freshTtlMs: 60_000,
    })

    // Leitura síncrona imediata (0ms) já entrega os últimos dados verificados com horário
    const cachedImmediate = service2.getCachedSnapshot()
    expect(cachedImmediate).not.toBeNull()
    expect(cachedImmediate?.flowBalanceCredits).toBe(12_314)
    expect(cachedImmediate?.benefits.lowerPriorityAvailable).toBe(true)
    expect(cachedImmediate?.benefits.hasConfirmedFreeImageModels).toBe(true)
    expect(cachedImmediate?.lastVerifiedAt).toBe(liveSnap.lastVerifiedAt)
    expect(cachedImmediate?.fromCache).toBe(true)

    // Navegação entre abas dentro do TTL não dispara nenhuma consulta ao FlowPilot
    const navSnap = await service2.getCapabilities({
      trigger: 'health_check',
      forceRefresh: false,
      allowStaleWhileRevalidate: true,
    })
    expect(provider2Calls).toBe(0)
    expect(navSnap.sourceStatus).toBe('cached_fresh')
    expect(navSnap.flowBalanceCredits).toBe(12_314)
  })

  it('3. Stale-while-revalidate + fallback não destrutivo: nunca perde saldo/modelos verificados em timeout ou FlowPilot offline/ocupado', async () => {
    let mode: 'online' | 'offline' | 'timeout' = 'online'
    const updates: Array<{ sourceStatus: string; balance: number | null; err: string | null }> = []

    const provider: FlowAccountProbeProvider = {
      getHealth: async () => {
        if (mode === 'offline') return { ok: false, version: null }
        if (mode === 'timeout') {
          throw new Error('Request aborted (timeout 15s)')
        }
        return { ok: true, version: '0.1.5' }
      },
      capabilities: async () => makeVerifiedCapabilities({ balance: 12_404 }),
    }

    const service = new FlowAccountCapabilitiesService({
      getInjectedProvider: () => provider,
      cacheFilePath,
      persistCache: true,
      freshTtlMs: 5_000,
      backgroundRefreshCooldownMs: 2_000,
      maxTransientRetries: 1,
      retryDelayMs: 50,
      onSnapshotUpdated: (snap) => {
        updates.push({
          sourceStatus: snap.sourceStatus,
          balance: snap.flowBalanceCredits,
          err: snap.liveVerificationError ?? null,
        })
      },
    })

    const initial = await service.getCapabilities({ trigger: 'startup', forceRefresh: true })
    expect(initial.flowBalanceCredits).toBe(12_404)
    expect(initial.sourceStatus).toBe('live')

    // Simula FlowPilot temporariamente offline e clique manual em Atualizar conta
    mode = 'offline'
    const duringOffline = await service.getCapabilities({
      trigger: 'manual_refresh',
      forceRefresh: true,
    })
    expect(duringOffline.sourceStatus).toBe('cached_last_verified')
    expect(duringOffline.fromCache).toBe(true)
    expect(duringOffline.flowBalanceCredits).toBe(12_404)
    expect(duringOffline.benefits.lowerPriorityAvailable).toBe(true)
    expect(duringOffline.benefits.hasConfirmedFreeImageModels).toBe(true)
    expect(duringOffline.lastVerifiedAt).toBe(initial.lastVerifiedAt)
    expect(duringOffline.liveVerificationError).toMatch(/FlowPilot offline|última consulta verificada/i)

    // Simula timeout transitório de rede: ainda preserva 12.404 créd. e modelos gratuitos!
    mode = 'timeout'
    const duringTimeout = await service.getCapabilities({
      trigger: 'manual_refresh',
      forceRefresh: true,
    })
    expect(duringTimeout.sourceStatus).toBe('cached_last_verified')
    expect(duringTimeout.flowBalanceCredits).toBe(12_404)
    expect(duringTimeout.benefits.omniAvailable).toBe(true)
    expect(duringTimeout.liveVerificationError).toMatch(/timeout|indisponível/i)
    expect(updates.length).toBeGreaterThanOrEqual(3)
  })

  it('4. Retentativa controlada em erro transitório e timeout global garantem que Atualizar conta nunca trava', async () => {
    let attempts = 0
    const flakyProvider: FlowAccountProbeProvider = {
      getHealth: async () => {
        attempts += 1
        if (attempts === 1) {
          throw new Error('fetch failed ECONNRESET')
        }
        return { ok: true, version: '0.1.5' }
      },
      capabilities: async () => makeVerifiedCapabilities({ balance: 12_314 }),
    }

    const serviceRetry = new FlowAccountCapabilitiesService({
      getInjectedProvider: () => flakyProvider,
      cacheFilePath,
      persistCache: true,
      maxTransientRetries: 1,
      retryDelayMs: 50,
    })

    const recovered = await serviceRetry.getCapabilities({ trigger: 'manual_refresh', forceRefresh: true })
    expect(attempts).toBe(2)
    expect(recovered.discoveredLive).toBe(true)
    expect(recovered.flowBalanceCredits).toBe(12_314)

    // Agora testa timeout global curto com provider travado (nunca resolve): deve encerrar e liberar inFlightRefresh!
    const hungProvider: FlowAccountProbeProvider = {
      getHealth: () => new Promise(() => undefined),
    }
    const serviceHung = new FlowAccountCapabilitiesService({
      getInjectedProvider: () => hungProvider,
      cacheFilePath, // herda cache persistido acima!
      persistCache: true,
      overallTimeoutMs: 4_000,
      maxTransientRetries: 0,
    })

    const start = Date.now()
    const afterTimeout = await serviceHung.getCapabilities({
      trigger: 'manual_refresh',
      forceRefresh: true,
    })
    const elapsed = Date.now() - start
    expect(elapsed).toBeGreaterThanOrEqual(3_800)
    expect(elapsed).toBeLessThan(6_500)
    expect(afterTimeout.sourceStatus).toBe('cached_last_verified')
    expect(afterTimeout.flowBalanceCredits).toBe(12_314)
    expect(afterTimeout.liveVerificationError).toMatch(/tempo limite/i)
  }, 12_000)

  it('5. Invalidação imediata do cache ao trocar de conta (account_switch) e em sessão deslogada (signed_out)', async () => {
    let activeAccount: 'A' | 'B' | 'signed_out' = 'A'

    const provider: FlowAccountProbeProvider = {
      getHealth: async () => ({ ok: true, version: '0.1.5' }),
      capabilities: async () => {
        if (activeAccount === 'signed_out') {
          return {
            ...makeVerifiedCapabilities({ balance: 0 }),
            authenticated: false,
            credits: null,
            image: { supported: true, models: [], discoveredModels: [], aspectRatios: [], counts: [] },
            imageToVideo: { supported: true, models: [], discoveredModels: [], durations: [] },
            directVideo: { supported: true, models: [], discoveredModels: [], durations: [] },
          }
        }
        if (activeAccount === 'B') {
          return makeVerifiedCapabilities({
            balance: 350,
            profileDir: 'C:\\Users\\Test\\FlowPilot\\account-b',
            freeImage: false,
            lowerPriorityFree: false,
          })
        }
        return makeVerifiedCapabilities({
          balance: 12_404,
          profileDir: 'C:\\Users\\Test\\FlowPilot\\account-a',
          freeImage: true,
          lowerPriorityFree: true,
        })
      },
      runDoctor: async () => ({
        chromeRunning: true,
        connected: true,
        signedIn: activeAccount !== 'signed_out',
        profileDir:
          activeAccount === 'B'
            ? 'C:\\Users\\Test\\FlowPilot\\account-b'
            : 'C:\\Users\\Test\\FlowPilot\\account-a',
        message: activeAccount === 'signed_out' ? 'signed_out' : 'OK',
      }),
    }

    const service = new FlowAccountCapabilitiesService({
      getInjectedProvider: () => provider,
      cacheFilePath,
      persistCache: true,
    })

    const snapA = await service.getCapabilities({ trigger: 'startup', forceRefresh: true })
    expect(snapA.flowBalanceCredits).toBe(12_404)
    expect(snapA.benefits.hasConfirmedFreeImageModels).toBe(true)
    expect(fs.existsSync(cacheFilePath)).toBe(true)

    // Troca de conta A -> B: invalida imediatamente o cache antigo e detecta alteração de conta/benefícios
    activeAccount = 'B'
    const snapB = await service.getCapabilities({ trigger: 'account_switch', forceRefresh: true })
    expect(snapB.flowBalanceCredits).toBe(350)
    expect(snapB.benefits.hasConfirmedFreeImageModels).toBe(false)
    expect(snapB.accountChangedSinceLastCheck).toBe(true)
    expect(snapB.sourceStatus).toBe('live')

    // Sessão deslogada explicitamente no Chrome: limpa cache em disco e não mascara login expirado
    activeAccount = 'signed_out'
    const snapSignedOut = await service.getCapabilities({ trigger: 'manual_refresh', forceRefresh: true })
    expect(snapSignedOut.authenticated).toBe(false)
    expect(snapSignedOut.discoveredLive).toBe(false)
    expect(snapSignedOut.fromCache).toBe(false)
    expect(fs.existsSync(cacheFilePath)).toBe(false)
    expect(service.getCachedSnapshot()?.authenticated ?? false).toBe(false)
  })

  it('6. Validação ao vivo obrigatória (pre_batch / pre_generation) nunca aceita cache antigo quando FlowPilot está offline', async () => {
    let online = true
    const provider: FlowAccountProbeProvider = {
      getHealth: async () => (online ? { ok: true, version: '0.1.5' } : { ok: false, version: null }),
      capabilities: async () => makeVerifiedCapabilities({ balance: 12_314 }),
    }

    const service = new FlowAccountCapabilitiesService({
      getInjectedProvider: () => provider,
      cacheFilePath,
      persistCache: true,
      freshTtlMs: 60_000,
    })

    // Popula cache quente
    const warm = await service.getCapabilities({ trigger: 'startup', forceRefresh: true })
    expect(warm.flowBalanceCredits).toBe(12_314)

    // FlowPilot cai
    online = false

    // Leitura normal de aba preserva cache com aviso (UX estável)
    const uiSnap = await service.getCapabilities({
      trigger: 'health_check',
      forceRefresh: false,
      allowStaleWhileRevalidate: true,
    })
    expect(uiSnap.flowBalanceCredits).toBe(12_314)
    expect(uiSnap.fromCache).toBe(true)

    // Mas validação pré-geração / pré-lote EXIGE consulta ao vivo (fail-closed!)
    const preGen = await service.getCapabilities({
      trigger: 'pre_generation',
      requireFreshLiveValidation: true,
    })
    expect(preGen.connected).toBe(false)
    expect(preGen.discoveredLive).toBe(false)
    expect(preGen.fromCache).toBe(false)

    const preBatch = await service.getCapabilities({
      trigger: 'pre_batch',
      requireFreshLiveValidation: true,
    })
    expect(preBatch.connected).toBe(false)
    expect(preBatch.discoveredLive).toBe(false)
    expect(preBatch.fromCache).toBe(false)
  })

  it('7. Custo Previsto (Flow) é sempre 0 créd. quando não há referências pendentes (mesmo com histórico antigo) ou quando modelo é gratuito', () => {
    // Produção "Abba, Pai" com 17/17 referências concluídas (0 pendentes)
    const doneForecast = computeProductionCostForecast({
      pendingImagesCount: 0,
      imageModelCredits: 0,
      imagePricingStatus: 'confirmed_free',
    })
    expect(doneForecast.knownPendingCredits).toBe(0)
    expect(doneForecast.hasUnknownCost).toBe(false)
    expect(doneForecast.allConfirmedFree).toBe(true)

    // Mesmo se preço ainda não carregou, 0 pendentes => custo previsto restante é 0 créd.
    const doneEvenUnknown = computeProductionCostForecast({
      pendingImagesCount: 0,
      imageModelCredits: null,
      imagePricingStatus: 'unknown',
    })
    expect(doneEvenUnknown.knownPendingCredits).toBe(0)
    expect(doneEvenUnknown.hasUnknownCost).toBe(false)

    // Com 17 pendentes e modelo gratuito confirmado => 0 créd.
    const pendingFree = computeProductionCostForecast({
      pendingImagesCount: 17,
      imageModelCredits: 0,
      imagePricingStatus: 'confirmed_free',
    })
    expect(pendingFree.knownPendingCredits).toBe(0)
    expect(pendingFree.allConfirmedFree).toBe(true)

    // Garante que nenhuma função de serviço tenta reiniciar FlowPilot
    const serviceSource = fs.readFileSync(
      path.resolve(__dirname, 'FlowAccountCapabilitiesService.ts'),
      'utf8',
    )
    expect(serviceSource).not.toMatch(/stopService|restartService|killFlowPilot/)
    expect(vi).toBeDefined()
  })

  it('8. Pré-lote com FlowPilot ocupado por outra produção reutiliza a validação ao vivo recente do mesmo perfil; troca de conta continua exigindo validação real', async () => {
    let busy = false
    const busyCaps = (): FlowProviderCapabilities => {
      const caps = makeVerifiedCapabilities({ balance: 12_314 })
      return {
        ...caps,
        busyWithRunningJob: true,
        credits: undefined,
        image: { ...caps.image, models: [], discoveredModels: [] },
        imageToVideo: { ...caps.imageToVideo, models: [], discoveredModels: [] },
        directVideo: { ...caps.directVideo, models: [], discoveredModels: [] },
      } as FlowProviderCapabilities
    }
    const provider: FlowAccountProbeProvider = {
      getHealth: async () => ({ ok: true, version: '0.1.5' }),
      capabilities: async () => (busy ? busyCaps() : makeVerifiedCapabilities({ balance: 12_314 })),
    }
    const service = new FlowAccountCapabilitiesService({
      getInjectedProvider: () => provider,
      cacheFilePath,
      persistCache: true,
      freshTtlMs: 60_000,
      // Atualizado: `pre_batch`/`pre_generation` agora reaproveitam snapshots ao vivo <= 5 min sem sondar /models.
      // Definimos `preGenerationFreshTtlMs: 0` aqui para exercitar especificamente o fallback ocupado (<= 6h) na 1ª tentativa.
      preGenerationFreshTtlMs: 0,
      maxTransientRetries: 2,
      retryDelayMs: 5,
    })

    const warm = await service.getCapabilities({ trigger: 'startup', forceRefresh: true })
    expect(warm.discoveredLive).toBe(true)

    busy = true
    const preBatch = await service.getCapabilities({
      trigger: 'pre_batch',
      forceRefresh: true,
      requireFreshLiveValidation: true,
    })
    expect(preBatch.fromCache).toBe(true)
    expect(preBatch.connected).toBe(true)
    expect(preBatch.authenticated).toBe(true)
    expect(preBatch.imageModels.map((m) => m.id)).toContain('Nano Banana 2.1')
    expect(preBatch.lastVerifiedAt).toBe(warm.lastVerifiedAt)
    expect(preBatch.validationDiagnostics?.stages.some((s) => s.errorCode === 'FLOW_SESSION_BUSY')).toBe(true)
    expect(isFlowAccountSnapshotUsableForGeneration(preBatch)).toBe(true)
    // Validação com mais de 6 h não é reutilizada.
    expect(isFlowAccountSnapshotUsableForGeneration(preBatch, Date.parse(warm.lastVerifiedAt!) + 7 * 3_600_000)).toBe(false)

    const accountSwitch = await service.getCapabilities({
      trigger: 'account_switch',
      forceRefresh: true,
      requireFreshLiveValidation: true,
    })
    expect(accountSwitch.fromCache).toBe(false)
    expect(accountSwitch.discoveredLive).toBe(false)
  })
})
