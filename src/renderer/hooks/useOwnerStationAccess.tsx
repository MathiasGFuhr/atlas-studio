import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { getAtlasApi } from '../lib/api'

export interface OwnerStationAccessContextValue {
  allowed: boolean
  ready: boolean
}

const OwnerStationAccessContext = createContext<OwnerStationAccessContextValue | null>(null)

/**
 * Mantém o estado de autorização da estação para recursos restritos ao proprietário
 * (Live Director e Atlas Neural). Começa sempre fechado (`allowed: false`).
 */
export function OwnerStationAccessProvider({ children }: { children: ReactNode }) {
  const api = getAtlasApi()
  const [allowed, setAllowed] = useState(false)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let cancelled = false
    const getAccess = api.workspace?.getOwnerStationAccess
    if (typeof getAccess === 'function') {
      void getAccess()
        .then((state) => {
          if (cancelled) return
          setAllowed(Boolean(state?.allowed))
          setReady(true)
        })
        .catch(() => {
          if (cancelled) return
          setAllowed(false)
          setReady(true)
        })
    } else {
      setAllowed(false)
      setReady(true)
    }

    return () => {
      cancelled = true
    }
  }, [api])

  const value = useMemo(() => ({ allowed, ready }), [allowed, ready])
  return (
    <OwnerStationAccessContext.Provider value={value}>
      {children}
    </OwnerStationAccessContext.Provider>
  )
}

export function useOptionalOwnerStationAccess(): OwnerStationAccessContextValue {
  const ctx = useContext(OwnerStationAccessContext)
  if (ctx) return ctx
  return { allowed: false, ready: true }
}
