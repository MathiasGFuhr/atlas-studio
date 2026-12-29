import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { getAtlasApi } from '../../lib/api'
import type { PlaybackStore } from '../../lib/editor/playbackStore'
import type { PreviewAiChatMessage, PreviewAiProvider, PreviewAiProviderStatus } from '../../../shared/atlasPreview/chat'
import { formatPreviewError, type PreviewProject } from '../../../shared/atlasPreview/contracts'
import type { VoiceAudioMeta } from '../../../shared/voice/voiceInput'
import { PreviewChatQueue, type PreviewChatJob } from './previewChatQueue'
import { revisionWhenTargetFree } from './sceneRequest'
import { useSessionState } from './useSessionState'

export interface PreviewAiChatOptions {
  project: PreviewProject
  store: PlaybackStore
  selectedSceneId: string | null
  selectedReferenceKey?: string | null
  surface?: 'visual' | 'scenes'
  disabled: boolean
  onSelectProvider?: (provider: PreviewAiProvider) => void
  onProjectUpdate: (next: PreviewProject, focusSceneId: string | null, seekSec: number | null) => void
  onExternalSync: (flags: { videoProductionUpdated?: boolean; comfyConfigUpdated?: boolean }) => void
}

const queues = new Map<string, PreviewChatQueue>()
function queueFor(previewId: string): PreviewChatQueue {
  let queue = queues.get(previewId)
  if (!queue) {
    queue = new PreviewChatQueue(async (job) => {
      const api = getAtlasApi().atlasPreview
      // Um pedido da fila sai depois que outros já mudaram a montagem: vale a revisão de agora.
      const revision = await revisionWhenTargetFree(() => api.get(previewId), {
        sceneId: job.sceneId,
        referenceKey: job.referenceKey ?? null,
      })
      return api.chatSend({
        previewId,
        revision,
        text: job.text,
        provider: job.provider,
        playheadSec: job.playheadSec,
        selectedSceneId: job.sceneId,
        ...(job.referenceKey ? { selectedReferenceKey: job.referenceKey } : {}),
        ...(job.surface ? { surface: job.surface } : {}),
        ...(job.voiceAudio ? { voiceAudio: job.voiceAudio } : {}),
      })
    })
    queues.set(previewId, queue)
  }
  return queue
}
const active = (job: PreviewChatJob) => job.status !== 'failed'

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
  const [provider, setLocalProvider] = useState<PreviewAiProvider | ''>(project.aiProvider ?? '')
  const [input, setInput] = useSessionState(`atlas.preview.${project.id}.chat`, '')
  const [voiceDraft, setVoiceDraft] = useState<VoiceAudioMeta | null>(null)
  const queue = queueFor(project.id)
  const jobs = useSyncExternalStore(queue.subscribe, queue.getSnapshot, queue.getSnapshot)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    if (project.aiProvider) setLocalProvider(project.aiProvider)
  }, [project.aiProvider])

  useEffect(() => {
    let alive = true
    getAtlasApi()
      .atlasPreview.chatGet(project.id)
      .then((snap) => {
        if (!alive) return
        setMessages(snap.messages)
        setProviders(snap.providers)
        setLocalProvider((prev) => {
          const preferred = latest.current.project.aiProvider ?? (prev || null)
          if (preferred && snap.providers.some((item) => item.id === preferred)) return preferred
          return (
            snap.providers.find((item) => item.id === 'antigravity' && item.ready)?.id ??
            snap.providers.find((item) => item.ready)?.id ??
            ''
          )
        })
      })
      .catch((err) => { if (alive) setError(formatPreviewError(err)) })
      .finally(() => { if (alive) setLoading(false) })
    return () => { alive = false }
  }, [project.id])

  const setProvider = useCallback((next: PreviewAiProvider) => {
    setLocalProvider(next)
    queue.retargetWaiting(next)
    latest.current.onSelectProvider?.(next)
  }, [queue])

  const readyProviders = providers.filter((item) => item.ready)
  const effectiveProvider: PreviewAiProvider | '' =
    readyProviders.length === 0
      ? ''
      : provider ||
        readyProviders.find((item) => item.id === 'antigravity')?.id ||
        readyProviders[0]?.id ||
        ''

  useEffect(() => queue.onSettled((job, result) => {
    if (!result) {
      // A montagem pode ter mudado antes da falha: a tela volta a mostrar o que está salvo.
      void getAtlasApi().atlasPreview.get(project.id).then((fresh) => latest.current.onProjectUpdate(fresh, null, null)).catch(() => undefined)
      return
    }
    setMessages(result.snapshot.messages)
    setProviders(result.snapshot.providers)
    // Se o usuário já clicou em outra cena, a resposta não rouba a seleção dele.
    const samePick = latest.current.selectedSceneId === job.sceneId
    latest.current.onProjectUpdate(result.project, samePick ? result.focusSceneId : null, samePick ? result.seekSec : null)
    if (result.videoProductionUpdated || result.comfyConfigUpdated) {
      latest.current.onExternalSync({ videoProductionUpdated: result.videoProductionUpdated, comfyConfigUpdated: result.comfyConfigUpdated })
    }
  }), [queue, project.id])

  /** `spoken`: conversa por voz. O rascunho digitado fica intacto e a falha aparece no painel de voz. */
  async function submit(rawText: string, overrideVoiceAudio?: VoiceAudioMeta | null, spoken = false) {
    const text = rawText.trim()
    const { selectedSceneId, selectedReferenceKey = null, surface = 'scenes', disabled, store } = latest.current
    if (spoken && (disabled || queue.getSnapshot().some(active))) throw new Error('Aguarde a operação atual terminar e tente de novo.')
    if (!text || disabled) return
    if (!effectiveProvider) {
      const message = 'Conecte Codex, Claude ou Antigravity em Configurações para usar o Chat IA.'
      if (spoken) throw new Error(message)
      setError(message)
      return
    }
    const voiceAudio = overrideVoiceAudio !== undefined ? overrideVoiceAudio : voiceDraft
    setError('')
    if (!spoken) {
      setInput('')
      setVoiceDraft(null)
    }
    const isVisual = surface === 'visual'
    const answer = queue.add({
      text,
      sceneId: isVisual ? null : selectedSceneId,
      referenceKey: isVisual ? selectedReferenceKey : null,
      surface,
      playheadSec: store.getTime(),
      provider: effectiveProvider as PreviewAiProvider,
      ...(voiceAudio ? { voiceAudio } : {}),
    })
    // Digitado: a falha fica junto do pedido, com "Tentar de novo".
    if (!spoken) return void answer.catch(() => undefined)
    return (await answer).snapshot.messages.filter((item) => item.role === 'assistant').at(-1)
  }

  function discard(id: string) {
    const job = queue.remove(id)
    if (job?.voiceAudio) void getAtlasApi().voice.deleteClip(job.voiceAudio.path).catch(() => undefined)
  }

  async function clear() {
    if (queue.getSnapshot().some(active)) return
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
    /** Pedidos em andamento, na fila ou com falha. `sending`: algum ainda vai responder. */
    jobs, sending: jobs.some(active), loading, error, submit, clear, discard, retry: (id: string) => queue.retry(id, (effectiveProvider || undefined) as PreviewAiProvider | undefined),
  }
}

export type PreviewAiChatSession = ReturnType<typeof usePreviewAiChat>
