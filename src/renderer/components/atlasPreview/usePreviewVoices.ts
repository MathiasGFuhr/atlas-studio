import { useCallback, useEffect, useRef, useState } from 'react'
import type { PreviewVoiceSnapshot, PreviewVoiceTurn } from '../../../shared/atlasPreview/voices'
import { getAtlasApi } from '../../lib/api'
import { conceptErrorText } from './usePreviewConcept'

const POLL_MS = 2000

export interface PreviewVoicesState {
  voices: PreviewVoiceSnapshot | null
  busy: boolean
  error: string
  listen: (secondaryChannelId: string | null) => void
  cancel: () => void
  manual: (secondaryChannelId: string | null) => void
  together: (secondaryChannelId: string | null) => void
  /** Cada correção é salva na hora; `confirmed` libera a criação das imagens. */
  save: (turns: PreviewVoiceTurn[], confirmed: boolean) => void
}

/** Quem canta cada trecho: a dupla e a plateia. A escuta segue no Atlas mesmo com esta tela fechada. */
export function usePreviewVoices(previewId: string, enabled: boolean): PreviewVoicesState {
  const [voices, setVoices] = useState<PreviewVoiceSnapshot | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const alive = useRef(true)
  // Correções seguidas vão em fila: a resposta de uma antiga não desfaz a mais nova na tela.
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const last = useRef(0)

  const run = useCallback((action: () => Promise<PreviewVoiceSnapshot>, wait: boolean) => {
    const turn = ++last.current
    if (wait) setBusy(true)
    setError('')
    queue.current = queue.current.then(action)
      .then((next) => { if (alive.current && turn === last.current) setVoices(next) })
      .catch(async (e) => {
        if (!alive.current) return
        setError(conceptErrorText(e))
        const saved = await getAtlasApi().atlasPreview.voicesGet(previewId).catch(() => null)
        if (saved && alive.current && turn === last.current) setVoices(saved)
      })
      .finally(() => { if (alive.current && wait) setBusy(false) })
  }, [previewId])

  useEffect(() => {
    alive.current = true
    if (enabled) run(() => getAtlasApi().atlasPreview.voicesGet(previewId), false)
    return () => { alive.current = false }
  }, [previewId, enabled, run])

  const listening = enabled && voices?.status === 'listening'
  useEffect(() => {
    if (!listening) return
    const timer = setInterval(() => {
      const turn = last.current
      getAtlasApi().atlasPreview.voicesGet(previewId).then((next) => { if (alive.current && turn === last.current) setVoices(next) }).catch(() => undefined)
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [listening, previewId])

  const call = () => getAtlasApi().atlasPreview
  return {
    voices, busy, error,
    listen: (channelId) => run(() => call().voicesListen(previewId, channelId), true),
    cancel: () => run(() => call().voicesCancel(previewId), true),
    manual: (channelId) => run(() => call().voicesManual(previewId, channelId), true),
    together: (channelId) => run(() => call().voicesTogether(previewId, channelId), true),
    save: (turns, confirmed) => {
      setVoices((old) => (old ? { ...old, turns, status: confirmed ? old.status : 'review' } : old))
      run(() => call().voicesSave({ previewId, turns, confirmed }), confirmed)
    },
  }
}
