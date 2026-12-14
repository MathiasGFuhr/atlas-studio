import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import {
  AI_CLIP_LOCKED,
  type AiClipUnlockResult,
} from '@shared/workspaceCapabilities'
import { getAtlasApi } from '../lib/api'

export interface AiClipAccessContextValue {
  unlocked: boolean
  ready: boolean
  unlock: (password: string) => Promise<AiClipUnlockResult>
  lock: () => Promise<void>
}

const AiClipAccessContext = createContext<AiClipAccessContextValue | null>(null)

export function AiClipAccessProvider({
  accountId,
  children,
}: {
  accountId?: string | null
  children: ReactNode
}) {
  const api = getAtlasApi()
  const [unlocked, setUnlocked] = useState(!AI_CLIP_LOCKED)
  const [ready, setReady] = useState(!AI_CLIP_LOCKED)

  useEffect(() => {
    if (!AI_CLIP_LOCKED) {
      setUnlocked(true)
      setReady(true)
      return
    }
    let cancelled = false
    const getAccess = api.workspace?.getAiClipAccess
    if (typeof getAccess === 'function') {
      void getAccess()
        .then((state) => {
          if (cancelled) return
          setUnlocked(Boolean(state?.unlocked))
          setReady(true)
        })
        .catch(() => {
          if (cancelled) return
          setUnlocked(false)
          setReady(true)
        })
    } else {
      setUnlocked(false)
      setReady(true)
    }

    const unbind =
      typeof api.workspace?.onAiClipAccessChanged === 'function'
        ? api.workspace.onAiClipAccessChanged((state) => {
            setUnlocked(Boolean(state?.unlocked))
            setReady(true)
          })
        : undefined

    return () => {
      cancelled = true
      unbind?.()
    }
  }, [api, accountId])

  const unlock = useCallback(
    async (password: string): Promise<AiClipUnlockResult> => {
      const invoke = api.workspace?.unlockAiClip
      if (typeof invoke !== 'function') {
        return {
          unlocked: false,
          error: 'Não foi possível validar a senha neste ambiente.',
        }
      }
      const result = await invoke(password)
      if (result.unlocked) {
        setUnlocked(true)
      }
      return result
    },
    [api],
  )

  const lock = useCallback(async () => {
    const invoke = api.workspace?.lockAiClip
    if (typeof invoke === 'function') {
      const state = await invoke()
      setUnlocked(Boolean(state?.unlocked))
      return
    }
    setUnlocked(!AI_CLIP_LOCKED)
  }, [api])

  const value = useMemo(
    () => ({ unlocked, ready, unlock, lock }),
    [unlocked, ready, unlock, lock],
  )

  return <AiClipAccessContext.Provider value={value}>{children}</AiClipAccessContext.Provider>
}

export function useOptionalAiClipAccess(): AiClipAccessContextValue {
  const ctx = useContext(AiClipAccessContext)
  if (ctx) return ctx
  return {
    unlocked: !AI_CLIP_LOCKED,
    ready: true,
    unlock: async () => ({
      unlocked: false,
      error: 'Acesso indisponível fora do aplicativo.',
    }),
    lock: async () => undefined,
  }
}

export function useAiClipAccess(): AiClipAccessContextValue {
  const ctx = useContext(AiClipAccessContext)
  if (!ctx) {
    throw new Error('useAiClipAccess precisa estar dentro de AiClipAccessProvider')
  }
  return ctx
}
