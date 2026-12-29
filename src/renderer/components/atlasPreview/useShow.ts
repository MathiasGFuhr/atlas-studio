import { useCallback, useEffect, useRef, useState } from 'react'
import { formatPreviewError } from '../../../shared/atlasPreview/contracts'
import type { PreviewShowView, ShowSong } from '../../../shared/atlasPreview/show'
import { getAtlasApi } from '../../lib/api'

const POLL_MS = 2500

export interface ShowState {
  view: PreviewShowView | null
  busy: boolean
  error: string
  setError: (text: string) => void
  /** Executa um pedido por vez; o resultado, quando é o show, já aparece na tela. */
  act: <T>(action: () => Promise<T>) => Promise<T | undefined>
  refresh: () => Promise<void>
}

/** O que as etapas de uma música precisam saber do show dela. */
export interface ShowSongContext {
  view: PreviewShowView
  song: ShowSong
  isLead: boolean
  leadName: string
  busy: boolean
  openLead: () => void
  act: ShowState['act']
}

const isView = (value: unknown): value is PreviewShowView => typeof value === 'object' && value !== null && 'show' in value && 'songs' in value

export function useShow(id: string | undefined): ShowState {
  const [view, setView] = useState<PreviewShowView | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const active = useRef(false)
  // Resposta pedida antes de uma ação não volta a tela para trás.
  const version = useRef(0)
  const refresh = useCallback(async () => {
    if (!id || active.current) return
    const asked = version.current
    const next = await getAtlasApi().atlasPreviewShows.get(id)
    if (asked === version.current) setView((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next))
  }, [id])
  useEffect(() => {
    setView(null)
    setError('')
    version.current += 1
    if (!id) return
    let alive = true
    const load = () => void refresh().catch((e) => { if (alive) setError(formatPreviewError(e)) })
    load()
    const timer = setInterval(load, POLL_MS)
    return () => { alive = false; version.current += 1; clearInterval(timer) }
  }, [id, refresh])
  const act = useCallback(async <T,>(action: () => Promise<T>): Promise<T | undefined> => {
    if (active.current) return undefined
    active.current = true
    version.current += 1
    setBusy(true)
    setError('')
    try {
      const result = await action()
      if (isView(result)) setView(result)
      return result
    } catch (e) {
      setError(formatPreviewError(e))
      return undefined
    } finally {
      active.current = false
      setBusy(false)
      void refresh().catch(() => { /* a próxima leitura tenta de novo */ })
    }
  }, [refresh])
  return { view, busy, error, setError, act, refresh }
}
