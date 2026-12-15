import { useEffect, useState } from 'react'

/** Formata segundos como `mm:ss`. */
export function formatElapsedMmSs(totalSec: number): string {
  const sec = Math.max(0, Math.floor(totalSec))
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`
}

/**
 * Relógio `mm:ss` contado a partir de `startedAt` (ISO) ou do momento em que montou.
 * O tique de 1 s fica neste componente: só o rótulo redesenha, não o módulo que o contém.
 */
export function LiveElapsedClock({ startedAt }: { startedAt?: string | null }) {
  const [originMs] = useState(() => Date.now())
  const parsed = startedAt ? Date.parse(startedAt) : Number.NaN
  const baseMs = Number.isFinite(parsed) ? parsed : originMs
  const [nowMs, setNowMs] = useState(() => Date.now())
  useEffect(() => {
    setNowMs(Date.now())
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [baseMs])
  return <>{formatElapsedMmSs((nowMs - baseMs) / 1000)}</>
}
