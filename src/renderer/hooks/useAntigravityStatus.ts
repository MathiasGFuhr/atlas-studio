import { useCallback, useEffect, useRef, useState } from 'react'
import type { AntigravityStatus } from '@shared/types'
import { getAtlasApi } from '../lib/api'

/** Espelha o status real do Antigravity via IPC — sem estado fictício. */
export function useAntigravityStatus(): AntigravityStatus | null {
  const api = getAtlasApi()
  const [status, setStatus] = useState<AntigravityStatus | null>(null)
  const lastStatusSignature = useRef('')

  const applyStatus = useCallback((next: AntigravityStatus | null) => {
    const signature = next ? JSON.stringify(next) : ''
    if (signature === lastStatusSignature.current) return
    lastStatusSignature.current = signature
    setStatus(next)
  }, [])

  useEffect(() => {
    void api.antigravity.status().then(applyStatus).catch(() => applyStatus(null))
  }, [api, applyStatus])

  useEffect(() => {
    return api.antigravity.onAuthStateChanged(applyStatus)
  }, [api, applyStatus])

  useEffect(() => {
    const timer = setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      void api.antigravity.status().then(applyStatus).catch(() => undefined)
    }, 30000)
    return () => clearInterval(timer)
  }, [api, applyStatus])

  return status
}
