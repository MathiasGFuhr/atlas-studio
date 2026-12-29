import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  normalizeAtlasAiProvider,
  resolvePreferredAtlasAiProvider,
  type AtlasAiProviderId,
  type AtlasAiProviderOption,
  type AtlasAiProvidersSnapshot,
} from '@shared/ai/providers'
import { getAtlasApi } from '../lib/api'
import { onSettingsChanged } from '../lib/settingsEvents'

function readSessionChoice(scopeKey?: string): AtlasAiProviderId | null {
  if (!scopeKey) return null
  try {
    return normalizeAtlasAiProvider(window.sessionStorage.getItem(`atlas.ai.scope.${scopeKey}`))
  } catch {
    return null
  }
}

function writeSessionChoice(scopeKey: string | undefined, value: AtlasAiProviderId): void {
  if (!scopeKey) return
  try {
    window.sessionStorage.setItem(`atlas.ai.scope.${scopeKey}`, value)
  } catch {
    /* ignore storage failures */
  }
}

export interface UseAtlasAiProvidersOptions {
  /** Escopo opcional para lembrar a troca de IA durante a sessão (ex.: 'release', 'compilations', 'shorts'). */
  scopeKey?: string
  /** Prioriza IAs com suporte a visão na seleção automática inicial. */
  requireVision?: boolean
  /** Prioriza IAs elegíveis para propostas de ação isoladas no Neural. */
  requireEditorProposals?: boolean
}

export interface UseAtlasAiProvidersResult {
  snapshot: AtlasAiProvidersSnapshot | null
  providers: AtlasAiProviderOption[]
  loading: boolean
  provider: AtlasAiProviderId | null
  selectedOption: AtlasAiProviderOption | null
  setProvider: (next: AtlasAiProviderId) => void
  refresh: () => Promise<void>
}

export function useAtlasAiProviders(options: UseAtlasAiProvidersOptions = {}): UseAtlasAiProvidersResult {
  const { scopeKey, requireVision = false, requireEditorProposals = false } = options
  const api = getAtlasApi()
  const [snapshot, setSnapshot] = useState<AtlasAiProvidersSnapshot | null>(null)
  const [loading, setLoading] = useState(true)
  const [explicit, setExplicit] = useState<AtlasAiProviderId | null>(() => readSessionChoice(scopeKey))

  const refresh = useCallback(async () => {
    if (!api.agents?.listProviders) {
      setLoading(false)
      return
    }
    try {
      const next = await api.agents.listProviders()
      setSnapshot(next)
    } catch {
      /* mantém último snapshot conhecido */
    } finally {
      setLoading(false)
    }
  }, [api])

  useEffect(() => {
    void refresh()
    const unsubSettings = onSettingsChanged(() => {
      void refresh()
    })
    const onFocus = () => {
      void refresh()
    }
    window.addEventListener('focus', onFocus)
    const unsubs: Array<() => void> = [unsubSettings, () => window.removeEventListener('focus', onFocus)]
    try {
      if (api.codex?.onAuthStateChanged) unsubs.push(api.codex.onAuthStateChanged(() => void refresh()))
      if (api.claude?.onAuthStateChanged) unsubs.push(api.claude.onAuthStateChanged(() => void refresh()))
      if (api.antigravity?.onAuthStateChanged) unsubs.push(api.antigravity.onAuthStateChanged(() => void refresh()))
    } catch {
      /* listeners opcionais em mocks */
    }
    return () => {
      for (const unsub of unsubs) unsub()
    }
  }, [api, refresh])

  const setProvider = useCallback(
    (next: AtlasAiProviderId) => {
      setExplicit(next)
      writeSessionChoice(scopeKey, next)
    },
    [scopeKey],
  )

  const providers = snapshot?.providers ?? []
  const provider = useMemo(() => {
    if (explicit) return explicit
    return resolvePreferredAtlasAiProvider(snapshot, null, {
      requireVision,
      requireEditorProposals,
    })
  }, [explicit, snapshot, requireVision, requireEditorProposals])

  const selectedOption = useMemo(
    () => providers.find((item) => item.id === provider) ?? null,
    [providers, provider],
  )

  return {
    snapshot,
    providers,
    loading,
    provider,
    selectedOption,
    setProvider,
    refresh,
  }
}
