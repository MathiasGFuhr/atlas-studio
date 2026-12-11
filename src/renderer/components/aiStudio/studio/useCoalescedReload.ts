import { useEffect, useRef } from 'react'

/**
 * Recarrega quando `signature` muda, agrupando mudanças em rajada (ex.: progresso de um lote em andamento muda a
 * produção várias vezes por segundo) e sem nunca rodar duas cargas ao mesmo tempo. A primeira carga é imediata.
 */
export function useCoalescedReload(signature: string, load: () => Promise<void>, delayMs = 1_500): void {
  const loadRef = useRef(load)
  loadRef.current = load
  const inFlight = useRef(false)
  const pending = useRef(false)
  const first = useRef(true)

  useEffect(() => {
    let cancelled = false
    const run = async () => {
      if (cancelled) return
      if (inFlight.current) {
        pending.current = true
        return
      }
      inFlight.current = true
      try {
        await loadRef.current()
      } finally {
        inFlight.current = false
        if (pending.current && !cancelled) {
          pending.current = false
          void run()
        }
      }
    }
    if (first.current) {
      first.current = false
      void run()
      return () => {
        cancelled = true
      }
    }
    const timer = setTimeout(() => void run(), delayMs)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [signature, delayMs])
}
