import { useEffect, useMemo, useSyncExternalStore } from 'react'
import {
  buildAiStudioImageModelCatalog,
  DEFAULT_AI_STUDIO_IMAGE_MODEL,
} from '@shared/aiStudio/flowImageModels'
import type {
  AiStudioFlowImageModelOption,
  AiStudioIpcFlowImageModelsResponse,
  FlowAccountCapabilitiesRequestOptions,
  FlowAccountCapabilitiesSnapshot,
} from '@shared/aiStudio/ipcTypes'
import { getAtlasApi } from './api'

export interface FlowAccountCapabilitiesStoreState {
  snapshot: FlowAccountCapabilitiesSnapshot | null
  /** True somente durante um refresh explícito ou primeira carga sem cache. */
  loading: boolean
  /** True quando há revalidação silenciosa em segundo plano enquanto dados em cache já estão visíveis. */
  refreshingInBackground: boolean
  lastError: string | null
  lastFetchedClientAtMs: number
}

const CLIENT_FRESH_WINDOW_MS = 15_000
const CLIENT_SAFETY_TIMEOUT_MS = 36_000

let state: FlowAccountCapabilitiesStoreState = {
  snapshot: null,
  loading: false,
  refreshingInBackground: false,
  lastError: null,
  lastFetchedClientAtMs: 0,
}

const listeners = new Set<() => void>()
let ipcSubscribed = false
let inFlightPromise: Promise<FlowAccountCapabilitiesSnapshot | null> | null = null
let inFlightIsForce = false

function emit(): void {
  for (const listener of listeners) {
    try {
      listener()
    } catch {
      /* ignora erro isolado de assinante React */
    }
  }
}

function setState(patch: Partial<FlowAccountCapabilitiesStoreState>): void {
  state = { ...state, ...patch }
  emit()
}

function hasVerifiedSnapshot(snap: FlowAccountCapabilitiesSnapshot | null): boolean {
  return Boolean(snap?.discoveredLive && snap?.authenticated)
}

function applyIncomingSnapshot(next: FlowAccountCapabilitiesSnapshot): void {
  // Nunca sobrescreve dados verificados com snapshot não verificado vazio a menos que seja signed_out explícito ou troca de conta
  const prev = state.snapshot
  const isExplicitSignedOut = Boolean(next.connected && !next.authenticated)
  const isAccountSwitch = next.trigger === 'account_switch'
  const shouldKeepPrevVerified =
    hasVerifiedSnapshot(prev) &&
    !hasVerifiedSnapshot(next) &&
    !isExplicitSignedOut &&
    !isAccountSwitch

  if (shouldKeepPrevVerified && prev) {
    setState({
      snapshot: {
        ...prev,
        connected: next.connected,
        sourceStatus: 'cached_last_verified',
        fromCache: true,
        refreshingInBackground: Boolean(next.refreshingInBackground),
        liveVerificationError:
          next.liveVerificationError ??
          next.warning ??
          'Não foi possível revalidar ao vivo no momento; mantendo última consulta verificada.',
      },
      refreshingInBackground: Boolean(next.refreshingInBackground),
      lastError: next.liveVerificationError ?? next.warning ?? null,
      lastFetchedClientAtMs: Date.now(),
    })
    return
  }

  setState({
    snapshot: next,
    refreshingInBackground: Boolean(next.refreshingInBackground),
    lastError: next.liveVerificationError ?? null,
    lastFetchedClientAtMs: Date.now(),
  })
}

function ensureIpcSubscription(): void {
  if (ipcSubscribed) return
  ipcSubscribed = true
  try {
    const api = getAtlasApi()
    api.aiStudio.onFlowAccountCapabilitiesUpdated?.((next) => {
      applyIncomingSnapshot(next)
    })
  } catch {
    /* modo sem preload */
  }
}

async function withClientTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null
  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Tempo limite atingido na consulta ao FlowPilot (${Math.round(timeoutMs / 1000)}s).`))
    }, timeoutMs)
  })
  try {
    return await Promise.race([promise, timeoutPromise])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

/**
 * Carrega ou revalida o perfil da conta Google Flow de forma centralizada e deduplicada em todo o renderer.
 * - Navegação entre abas reaproveita o snapshot imediatamente (0ms) sem disparar consultas redundantes.
 * - Timeout de segurança no renderer garante que o botão "Atualizar conta" nunca fique travado.
 */
export async function loadFlowAccountCapabilities(
  opts: FlowAccountCapabilitiesRequestOptions = {},
): Promise<FlowAccountCapabilitiesSnapshot | null> {
  ensureIpcSubscription()
  const forceRefresh = Boolean(opts.forceRefresh || opts.requireFreshLiveValidation)
  const trigger = opts.trigger ?? (forceRefresh ? 'manual_refresh' : 'health_check')
  const allowStaleWhileRevalidate = opts.allowStaleWhileRevalidate ?? !forceRefresh

  // 1. Reaproveitamento imediato (0ms) ao navegar entre abas quando já temos snapshot recente na sessão
  if (
    !forceRefresh &&
    state.snapshot &&
    Date.now() - state.lastFetchedClientAtMs < CLIENT_FRESH_WINDOW_MS
  ) {
    return state.snapshot
  }

  // 2. Deduplicação single-flight no renderer
  if (inFlightPromise && (!forceRefresh || inFlightIsForce)) {
    return inFlightPromise
  }

  const hasExistingVerified = hasVerifiedSnapshot(state.snapshot)
  if (forceRefresh || !hasExistingVerified) {
    setState({ loading: true, lastError: null })
  } else {
    setState({ refreshingInBackground: true })
  }

  const api = getAtlasApi()
  inFlightIsForce = forceRefresh
  const promise = withClientTimeout(
    api.aiStudio.getFlowAccountCapabilities({
      trigger,
      forceRefresh,
      requireFreshLiveValidation: opts.requireFreshLiveValidation,
      allowStaleWhileRevalidate,
    }),
    CLIENT_SAFETY_TIMEOUT_MS,
  )
    .then((snap) => {
      applyIncomingSnapshot(snap)
      return state.snapshot ?? snap
    })
    .catch((err) => {
      const msg = err instanceof Error ? err.message : String(err)
      if (hasVerifiedSnapshot(state.snapshot) && state.snapshot) {
        setState({
          snapshot: {
            ...state.snapshot,
            sourceStatus: 'cached_last_verified',
            fromCache: true,
            refreshingInBackground: false,
            liveVerificationError: msg,
          },
          lastError: msg,
          refreshingInBackground: false,
        })
      } else {
        setState({ lastError: msg, refreshingInBackground: false })
      }
      return state.snapshot
    })
    .finally(() => {
      if (inFlightPromise === promise) {
        inFlightPromise = null
        inFlightIsForce = false
      }
      setState({
        loading: false,
        refreshingInBackground: Boolean(state.snapshot?.refreshingInBackground),
      })
    })

  inFlightPromise = promise
  return promise
}

function subscribe(listener: () => void): () => void {
  ensureIpcSubscription()
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function getSnapshotState(): FlowAccountCapabilitiesStoreState {
  return state
}

/**
 * Converte o snapshot centralizado da conta em catálogo de modelos de imagem sem disparar 2ª consulta IPC.
 */
export function deriveFlowImageModelsFromCapabilities(
  caps: FlowAccountCapabilitiesSnapshot | null,
  selectedModelId?: string | null,
  defaultModel?: string | null,
): AiStudioIpcFlowImageModelsResponse {
  const effectiveDefault = defaultModel?.trim() || DEFAULT_AI_STUDIO_IMAGE_MODEL
  const liveAsProviderOpts = (caps?.imageModels ?? []).map((m) => ({
    id: m.id,
    label: m.label,
    supportsImage: true,
    supportsVideo: false,
    aspectRatios: m.aspectRatios,
    credits: m.confirmedCredits ?? undefined,
    discoveredFromProvider: m.discoveredLive,
  }))
  const models: AiStudioFlowImageModelOption[] = buildAiStudioImageModelCatalog(liveAsProviderOpts, {
    discoveredLive: Boolean(caps?.discoveredLive),
    selectedModelId: selectedModelId ?? effectiveDefault,
  })
  return {
    connected: Boolean(caps?.connected),
    authenticated: Boolean(caps?.authenticated),
    discoveredLive: Boolean(caps?.discoveredLive),
    defaultModel: effectiveDefault,
    flowBalanceCredits: caps?.flowBalanceCredits ?? null,
    models,
    checkedAt: caps?.checkedAt ?? new Date().toISOString(),
    warning: caps?.warning ?? caps?.liveVerificationError ?? null,
  }
}

/**
 * Hook React compartilhado entre todas as abas do Atlas AI Studio e Configurações.
 * Garante 0ms ao alternar entre abas e 1 única consulta deduplicada em segundo plano.
 */
export function useFlowAccountCapabilities(opts?: {
  autoLoad?: boolean
  selectedImageModelId?: string | null
  defaultImageModel?: string | null
}) {
  const autoLoad = opts?.autoLoad ?? true
  const store = useSyncExternalStore(subscribe, getSnapshotState, getSnapshotState)

  useEffect(() => {
    if (!autoLoad) return
    void loadFlowAccountCapabilities({
      trigger: 'health_check',
      forceRefresh: false,
      allowStaleWhileRevalidate: true,
    })
  }, [autoLoad])

  const imageModelsResponse = useMemo(
    () =>
      deriveFlowImageModelsFromCapabilities(
        store.snapshot,
        opts?.selectedImageModelId,
        opts?.defaultImageModel,
      ),
    [store.snapshot, opts?.selectedImageModelId, opts?.defaultImageModel],
  )

  return {
    capabilities: store.snapshot,
    loading: store.loading,
    refreshingInBackground: store.refreshingInBackground,
    lastError: store.lastError,
    imageModelsResponse,
    refresh: (refreshOpts?: FlowAccountCapabilitiesRequestOptions) =>
      loadFlowAccountCapabilities({
        trigger: 'manual_refresh',
        forceRefresh: true,
        allowStaleWhileRevalidate: false,
        ...refreshOpts,
      }),
  }
}
