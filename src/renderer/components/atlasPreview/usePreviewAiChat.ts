import { useEffect, useRef, useState } from 'react'
import { getAtlasApi } from '../../lib/api'
import type { PlaybackStore } from '../../lib/editor/playbackStore'
import type { PreviewAiChatMessage, PreviewAiProvider, PreviewAiProviderStatus } from '../../../shared/atlasPreview/chat'
import { formatPreviewError, type PreviewProject } from '../../../shared/atlasPreview/contracts'
import type { VoiceAudioMeta } from '../../../shared/voice/voiceInput'
import { useSessionState } from './useSessionState'

export interface PreviewAiChatOptions {
  project: PreviewProject
  store: PlaybackStore
  selectedSceneId: string | null
  disabled: boolean
  onProjectUpdate: (next: PreviewProject, focusSceneId: string | null, seekSec: number | null) => void
  onExternalSync: (flags: { videoProductionUpdated?: boolean; comfyConfigUpdated?: boolean }) => void
}

/**
 * Conversa com o Diretor IA. Vive na área de trabalho, não no painel: trocar de painel ou de aba
 * não perde o texto digitado, o pedido em andamento nem a resposta.
 */
export function usePreviewAiChat(options: PreviewAiChatOptions) {
  const { project } = options
  // A IA demora a responder: a resposta precisa enxergar a cena e a tela de agora, não as do envio.
  const latest = useRef(options)
  latest.current = options
  const [messages, setMessages] = useState<PreviewAiChatMessage[]>([])
  const [providers, setProviders] = useState<PreviewAiProviderStatus[]>([])
  const [provider, setProvider] = useState<PreviewAiProvider | ''>('')
  const [input, setInput] = useSessionState(`atlas.preview.${project.id}.chat`, '')
  const [voiceDraft, setVoiceDraft] = useState<VoiceAudioMeta | null>(null)
  const [pending, setPending] = useState<{ text: string; sceneId: string | null } | null>(null)
  const sendingRef = useRef(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let alive = true
    getAtlasApi()
      .atlasPreview.chatGet(project.id)
      .then((snap) => {
        if (!alive) return
        setMessages(snap.messages)
        setProviders(snap.providers)
        setProvider((prev) =>
          prev && snap.providers.some((item) => item.id === prev && item.ready)
            ? prev
            : snap.providers.find((item) => item.ready)?.id ?? '',
        )
      })
      .catch((err) => { if (alive) setError(formatPreviewError(err)) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [project.id])

  const readyProviders = providers.filter((item) => item.ready)
  const effectiveProvider = provider || readyProviders[0]?.id || ''

  /** `spoken`: conversa por voz. O rascunho digitado fica intacto e a falha aparece no painel de voz. */
  async function submit(rawText: string, overrideVoiceAudio?: VoiceAudioMeta | null, spoken = false) {
    const text = rawText.trim()
    const { project: current, selectedSceneId, disabled, store } = latest.current
    if (spoken && (disabled || sendingRef.current)) throw new Error('Aguarde a operação atual terminar e tente de novo.')
    if (!text || disabled || sendingRef.current) return
    if (!effectiveProvider) {
      const message = 'Conecte Codex, Claude ou Antigravity em Configurações para usar o Chat IA.'
      if (spoken) throw new Error(message)
      setError(message)
      return
    }
    const voiceAudio = overrideVoiceAudio !== undefined ? overrideVoiceAudio : voiceDraft
    sendingRef.current = true
    setPending({ text, sceneId: selectedSceneId })
    setError('')
    if (!spoken) {
      setInput('')
      setVoiceDraft(null)
    }
    try {
      const res = await getAtlasApi().atlasPreview.chatSend({
        previewId: current.id,
        revision: current.revision,
        text,
        provider: effectiveProvider as PreviewAiProvider,
        playheadSec: store.getTime(),
        selectedSceneId,
        ...(voiceAudio ? { voiceAudio } : {}),
      })
      setMessages(res.snapshot.messages)
      setProviders(res.snapshot.providers)
      // Se o usuário já clicou em outra cena, a resposta não rouba a seleção dele.
      const samePick = latest.current.selectedSceneId === selectedSceneId
      latest.current.onProjectUpdate(res.project, samePick ? res.focusSceneId : null, samePick ? res.seekSec : null)
      if (res.videoProductionUpdated || res.comfyConfigUpdated) {
        latest.current.onExternalSync({
          videoProductionUpdated: res.videoProductionUpdated,
          comfyConfigUpdated: res.comfyConfigUpdated,
        })
      }
      return res.snapshot.messages.filter((item) => item.role === 'assistant').at(-1)
    } catch (err) {
      // Sem recarregar, o próximo envio sairia com a revisão antiga e falharia de novo.
      await getAtlasApi().atlasPreview.get(current.id)
        .then((fresh) => latest.current.onProjectUpdate(fresh, null, null))
        .catch(() => undefined)
      if (spoken) throw err
      setInput((typed) => typed || text)
      if (voiceAudio) setVoiceDraft((draft) => draft ?? voiceAudio)
      setError(formatPreviewError(err))
    } finally {
      sendingRef.current = false
      setPending(null)
    }
  }

  async function clear() {
    if (sendingRef.current) return
    setError('')
    try {
      const snap = await getAtlasApi().atlasPreview.chatClear(project.id)
      setMessages(snap.messages)
      setProviders(snap.providers)
    } catch (err) {
      setError(formatPreviewError(err))
    }
  }

  return {
    messages, providers, readyProviders, effectiveProvider, setProvider,
    input, setInput, voiceDraft, setVoiceDraft,
    pending, sending: pending !== null, loading, error, submit, clear,
  }
}

export type PreviewAiChatSession = ReturnType<typeof usePreviewAiChat>
