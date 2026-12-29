import { useCallback, useEffect, useRef, useState } from 'react'
import type { PreviewConceptMessage, PreviewConceptSnapshot } from '../../../shared/atlasPreview/concept'
import { formatPreviewError, type PreviewAutomaticConfig, type PreviewConceptIdea } from '../../../shared/atlasPreview/contracts'
import type { VoiceAudioMeta } from '../../../shared/voice/voiceInput'
import { getAtlasApi } from '../../lib/api'

const SAVE_DELAY_MS = 700
const POLL_MS = 2000

export const conceptErrorText = (e: unknown) => formatPreviewError(e)

export interface PreviewConceptState {
  loading: boolean
  stage: 'music' | 'idea' | null
  config: PreviewAutomaticConfig
  idea: PreviewConceptIdea | null
  ideaConfig: PreviewAutomaticConfig | null
  previous: PreviewConceptIdea | null
  messages: PreviewConceptMessage[]
  provider: string | null
  basis: string[]
  error: string
  setError: (text: string) => void
  changeConfig: (patch: Partial<PreviewAutomaticConfig>) => void
  changeIdea: (patch: Partial<PreviewConceptIdea>) => void
  undo: () => void
  /** Rejeita quando a IA falha; o texto digitado continua com quem chamou. */
  ask: (text?: string, voiceAudio?: VoiceAudioMeta | null) => Promise<PreviewConceptSnapshot>
}

/** Ideia do clipe e escolhas da produção: guardadas por Preview, editáveis à mão ou em conversa com a IA. */
export function usePreviewConcept(previewId: string, enabled: boolean, initialConfig: PreviewAutomaticConfig, beforeAsk?: () => Promise<void>): PreviewConceptState {
  const [loading, setLoading] = useState(enabled)
  const [stage, setStage] = useState<'music' | 'idea' | null>(null)
  const [error, setError] = useState('')
  const [draft, setDraft] = useState<{ config: PreviewAutomaticConfig; idea: PreviewConceptIdea | null }>({ config: initialConfig, idea: null })
  const [meta, setMeta] = useState<Pick<PreviewConceptSnapshot, 'ideaConfig' | 'previous' | 'messages' | 'provider' | 'basis'>>({
    ideaConfig: null, previous: null, messages: [], provider: null, basis: [],
  })
  const draftRef = useRef(draft)
  const beforeAskRef = useRef(beforeAsk)
  beforeAskRef.current = beforeAsk
  const dirty = useRef(false)
  const asking = useRef(false)
  const alive = useRef(true)

  const put = useCallback((next: typeof draft) => {
    draftRef.current = next
    setDraft(next)
  }, [])

  const apply = useCallback((snap: PreviewConceptSnapshot) => {
    put({ config: snap.config ?? draftRef.current.config, idea: snap.idea })
    setMeta({ ideaConfig: snap.ideaConfig, previous: snap.previous, messages: snap.messages, provider: snap.provider, basis: snap.basis })
    setStage(snap.stage)
  }, [put])

  const flush = useCallback(async () => {
    if (!dirty.current) return
    dirty.current = false
    try {
      await getAtlasApi().atlasPreview.conceptSave({ previewId, ...draftRef.current })
    } catch (e) {
      dirty.current = true
      if (alive.current) setError(conceptErrorText(e))
    }
  }, [previewId])

  useEffect(() => {
    alive.current = true
    if (!enabled) {
      setLoading(false)
      return
    }
    let current = true
    setLoading(true)
    getAtlasApi().atlasPreview.conceptGet(previewId)
      .then((snap) => {
        if (!current) return
        apply(snap)
        if (snap.error) setError(snap.error)
      })
      .catch((e) => { if (current) setError(conceptErrorText(e)) })
      .finally(() => { if (current) setLoading(false) })
    return () => {
      current = false
      alive.current = false
      void flush()
    }
  }, [previewId, enabled, apply, flush])

  useEffect(() => {
    if (!dirty.current) return
    const timer = setTimeout(() => void flush(), SAVE_DELAY_MS)
    return () => clearTimeout(timer)
  }, [draft, flush])

  // A análise continua quando o usuário troca de aba: ao voltar, a tela acompanha até terminar.
  const working = stage !== null
  useEffect(() => {
    if (!working) return
    let current = true
    const timer = setInterval(() => {
      getAtlasApi().atlasPreview.conceptGet(previewId)
        .then((snap) => {
          if (!current) return
          if (asking.current) {
            if (snap.stage) setStage(snap.stage)
          } else {
            apply(snap)
            if (!snap.stage && snap.error) setError(snap.error)
          }
        })
        .catch(() => undefined)
    }, POLL_MS)
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [working, previewId, apply])

  const edit = (next: typeof draft) => {
    dirty.current = true
    put(next)
  }

  const ask: PreviewConceptState['ask'] = async (text, voiceAudio) => {
    if (asking.current || stage) throw new Error('A IA ainda está trabalhando na ideia do clipe.')
    asking.current = true
    // O pedido leva o que está na tela; não precisa salvar antes.
    dirty.current = false
    setError('')
    setStage('music')
    try {
      await beforeAskRef.current?.()
      const snap = await getAtlasApi().atlasPreview.conceptAsk({
        previewId, ...draftRef.current, ...(text ? { text } : {}), ...(voiceAudio ? { voiceAudio } : {}),
      })
      if (alive.current) apply(snap)
      return snap
    } catch (e) {
      dirty.current = true
      if (alive.current) {
        setStage(null)
        put({ ...draftRef.current })
      }
      throw e
    } finally {
      asking.current = false
    }
  }

  return {
    loading, stage, error, setError, ...draft, ...meta, ask,
    changeConfig: (patch) => edit({ ...draftRef.current, config: { ...draftRef.current.config, ...patch } }),
    changeIdea: (patch) => { if (draftRef.current.idea) edit({ ...draftRef.current, idea: { ...draftRef.current.idea, ...patch } }) },
    undo: () => {
      const back = meta.previous
      if (!back) return
      setMeta((old) => ({ ...old, previous: draftRef.current.idea }))
      edit({ ...draftRef.current, idea: back })
    },
  }
}
