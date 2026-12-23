import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { AlertCircle, Check, Loader2, RefreshCw, Send, Sparkles, Trash2 } from 'lucide-react'
import { getAtlasApi } from '../../lib/api'
import type { PlaybackStore } from '../../lib/editor/playbackStore'
import type {
  PreviewAiChatMessage,
  PreviewAiProvider,
  PreviewAiProviderStatus,
} from '../../../shared/atlasPreview/chat'
import { trackLabel, type PreviewProject, type PreviewScene } from '../../../shared/atlasPreview/contracts'
import { Button } from './controls'

const clock = (t: number) =>
  `${Math.floor(Math.max(0, t) / 60).toString().padStart(2, '0')}:${(Math.max(0, t) % 60).toFixed(2).padStart(5, '0')}`

const errorText = (e: unknown) =>
  String(e instanceof Error ? e.message : e).replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '')

interface PreviewAiChatPanelProps {
  project: PreviewProject
  store: PlaybackStore
  selectedScene: PreviewScene | undefined
  disabled: boolean
  generateDisabled?: boolean
  onProjectUpdate: (next: PreviewProject, focusSceneId: string | null, seekSec: number | null) => void
  onFocusScene: (sceneId: string | undefined, startSec: number | undefined) => void
  onGenerateScenes: (sceneIds: string[]) => void
  onRegenerateReference?: (key: string) => void
  onExternalSync?: (flags: { videoProductionUpdated?: boolean; comfyConfigUpdated?: boolean }) => void
}

export function PreviewAiChatPanel({
  project,
  store,
  selectedScene,
  disabled,
  generateDisabled,
  onProjectUpdate,
  onFocusScene,
  onGenerateScenes,
  onRegenerateReference,
  onExternalSync,
}: PreviewAiChatPanelProps) {
  const [messages, setMessages] = useState<PreviewAiChatMessage[]>([])
  const [providers, setProviders] = useState<PreviewAiProviderStatus[]>([])
  const [provider, setProvider] = useState<PreviewAiProvider | ''>('')
  const [input, setInput] = useState('')
  const [sending, setSending] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const threadRef = useRef<HTMLDivElement>(null)
  const time = useSyncExternalStore(store.subscribe, store.getTime, store.getTime)

  useEffect(() => {
    let alive = true
    setLoading(true)
    setError('')
    getAtlasApi()
      .atlasPreview.chatGet(project.id)
      .then((snap) => {
        if (!alive) return
        setMessages(snap.messages)
        setProviders(snap.providers)
        const ready = snap.providers.find((item) => item.ready)
        setProvider((prev) =>
          prev && snap.providers.some((item) => item.id === prev && item.ready) ? prev : ready?.id ?? '',
        )
      })
      .catch((err) => {
        if (alive) setError(errorText(err))
      })
      .finally(() => {
        if (alive) setLoading(false)
      })
    return () => {
      alive = false
    }
  }, [project.id])

  useEffect(() => {
    const el = threadRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages.length, sending])

  const readyProviders = providers.filter((item) => item.ready)
  const effectiveProvider = provider || readyProviders[0]?.id || ''
  const canSend = !disabled && !sending && !loading && Boolean(effectiveProvider) && input.trim().length > 0

  async function submitText(rawText: string) {
    const text = rawText.trim()
    if (!text || disabled || sending) return
    if (!effectiveProvider) {
      setError('Conecte Codex, Claude ou Antigravity em Configurações para usar o Chat IA.')
      return
    }
    setSending(true)
    setError('')
    setInput('')
    try {
      const res = await getAtlasApi().atlasPreview.chatSend({
        previewId: project.id,
        revision: project.revision,
        text,
        provider: effectiveProvider as PreviewAiProvider,
        playheadSec: store.getTime(),
        selectedSceneId: selectedScene?.id ?? null,
      })
      setMessages(res.snapshot.messages)
      setProviders(res.snapshot.providers)
      onProjectUpdate(res.project, res.focusSceneId, res.seekSec)
      if (res.videoProductionUpdated || res.comfyConfigUpdated) {
        onExternalSync?.({
          videoProductionUpdated: res.videoProductionUpdated,
          comfyConfigUpdated: res.comfyConfigUpdated,
        })
      }
    } catch (err) {
      setInput(text)
      setError(errorText(err))
    } finally {
      setSending(false)
    }
  }

  async function handleClear() {
    if (sending || !messages.length) return
    setError('')
    try {
      const snap = await getAtlasApi().atlasPreview.chatClear(project.id)
      setMessages(snap.messages)
      setProviders(snap.providers)
    } catch (err) {
      setError(errorText(err))
    }
  }

  const quickPrompts = [
    {
      label: 'Analisar instrumentos na música',
      text: 'Analise o áudio completo e os trechos instrumentais da música, me diga onde entram solos/cordas/instrumentos em destaque e ajuste a faixa Banda e o StageSheet se faltar algum instrumento.',
    },
    {
      label: `Criar plateia em ${clock(time).slice(0, 5)}`,
      text: `Crie uma cena de plateia reagindo aqui na agulha (${clock(time)}) com cerca de 3 segundos, sem cantor cantando.`,
    },
    ...(selectedScene
      ? [
          {
            label: 'Refazer cena selecionada',
            text: `Refaça o prompt visual da cena selecionada ("${selectedScene.title}") deixando mais cinematográfica e expressiva, mantendo a continuidade do show.`,
          },
        ]
      : []),
    {
      label: 'Cobrir trocas de LipSync',
      text: 'Posicione cenas de cobertura (Plateia, Banda ou B-roll) exatamente sobre as trocas entre cenas consecutivas de LipSync.',
    },
    {
      label: 'Revisar LipSync sem canto',
      text: 'Verifique a legenda e o áudio da música e converta qualquer cena de LipSync sem canto para Banda ou B-roll.',
    },
  ]

  function eligibleRefKeys(keys: string[] | undefined): Array<{ key: string; title: string }> {
    if (!keys?.length || !project.automation?.references?.length) return []
    return keys
      .map((key) => project.automation!.references.find((j) => j.key === key))
      .filter((job): job is NonNullable<typeof job> => Boolean(job && !['queued', 'running', 'uncertain'].includes(job.status)))
      .map((job) => ({ key: job.key, title: job.title }))
  }

  function eligibleGenerateIds(ids: string[] | undefined): string[] {
    if (!ids?.length) return []
    return ids.filter((id) => {
      const s = project.scenes.find((item) => item.id === id)
      return Boolean(
        s &&
          !s.locked &&
          s.imagePrompt.trim() &&
          !['queued', 'running', 'uncertain'].includes(s.generation?.status ?? ''),
      )
    })
  }

  return (
    <div className="ap-chat">
      <div className="ap-chat-bar">
        <label className="ap-chat-provider">
          <span className="sr-only">Provedor de IA</span>
          <select
            aria-label="Provedor de IA"
            value={effectiveProvider}
            disabled={sending || loading || readyProviders.length === 0}
            onChange={(e) => setProvider(e.target.value as PreviewAiProvider)}
          >
            {providers.length === 0 && <option value="">Carregando IA…</option>}
            {providers.length > 0 && readyProviders.length === 0 && <option value="">Nenhuma IA conectada</option>}
            {providers.map((item) => (
              <option key={item.id} value={item.id} disabled={!item.ready}>
                {item.label} {item.ready ? '· conectado' : '· desconectado'}
              </option>
            ))}
          </select>
        </label>
        {messages.length > 0 && (
          <Button
            secondary
            disabled={sending}
            aria-label="Limpar conversa"
            title="Limpar conversa"
            onClick={() => void handleClear()}
          >
            <Trash2 size={14} />
          </Button>
        )}
      </div>

      <div className="ap-chat-context" aria-label="Contexto atual da timeline">
        <span className="ap-chat-context-time">Agulha {clock(time)}</span>
        <span className="ap-chat-context-scene">
          {selectedScene
            ? `${trackLabel(selectedScene.track)} · ${selectedScene.title}`
            : 'Nenhuma cena selecionada'}
        </span>
      </div>

      {error && (
        <div role="alert" className="ap-chat-error">
          <AlertCircle size={14} />
          <span>{error}</span>
        </div>
      )}

      {!loading && readyProviders.length === 0 && (
        <p className="ap-chat-hint">
          Conecte Codex, Claude ou Antigravity em Configurações para dirigir e editar a timeline por chat.
        </p>
      )}

      <div className="ap-chat-thread" ref={threadRef}>
        {loading ? (
          <p className="ap-chat-empty">
            <Loader2 size={14} className="ap-spin" /> Carregando conversa…
          </p>
        ) : messages.length === 0 ? (
          <div className="ap-chat-welcome">
            <p>
              Acesso total ao projeto: áudio e análise espectral, legenda, letra, StageSheet/câmeras, cenas,
              referências, vídeo e configurações Comfy/Flow. Peça qualquer ajuste em linguagem natural.
            </p>
            <div className="ap-chat-suggestions">
              {quickPrompts.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className="ap-chat-chip"
                  disabled={disabled || sending || !effectiveProvider}
                  onClick={() => void submitText(item.text)}
                >
                  <Sparkles size={12} />
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          messages.map((msg) => {
            const genIds = eligibleGenerateIds(msg.recommendedGenerateSceneIds)
            const refKeys = eligibleRefKeys(msg.recommendedRegenerateRefKeys)
            const actionDisabled = (generateDisabled ?? disabled) || sending
            return (
              <div key={msg.id} className={'ap-chat-msg ap-chat-msg-' + msg.role}>
                <div className="ap-chat-msg-head">
                  <span>{msg.role === 'user' ? 'Você' : `Diretor IA${msg.provider ? ` · ${msg.provider}` : ''}`}</span>
                </div>
                <p className="ap-chat-msg-text">{msg.text}</p>
                {msg.actions && msg.actions.length > 0 && (
                  <div className="ap-chat-actions">
                    {msg.actions.map((act, idx) => (
                      <button
                        key={`${msg.id}-a-${idx}`}
                        type="button"
                        className={'ap-chat-action ' + (act.status === 'applied' ? 'ap-chat-action-ok' : 'ap-chat-action-skip')}
                        disabled={!act.sceneId && act.start == null}
                        onClick={() => onFocusScene(act.sceneId, act.start)}
                      >
                        {act.status === 'applied' ? <Check size={12} /> : <AlertCircle size={12} />}
                        <span>
                          {act.summary}
                          {act.error ? ` (${act.error})` : ''}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
                {(genIds.length > 0 || (refKeys.length > 0 && onRegenerateReference)) && (
                  <div className="ap-chat-gen">
                    {genIds.length > 0 && (
                      <Button disabled={actionDisabled} onClick={() => onGenerateScenes(genIds)}>
                        <RefreshCw size={13} /> Gerar imagem no Flow ({genIds.length})
                      </Button>
                    )}
                    {onRegenerateReference &&
                      refKeys.map((refItem) => (
                        <Button
                          key={refItem.key}
                          secondary
                          disabled={actionDisabled}
                          onClick={() => onRegenerateReference(refItem.key)}
                        >
                          <RefreshCw size={13} /> Regenerar ref · {refItem.title}
                        </Button>
                      ))}
                  </div>
                )}
              </div>
            )
          })
        )}
        {sending && (
          <div className="ap-chat-msg ap-chat-msg-assistant">
            <p className="ap-chat-empty">
              <Loader2 size={14} className="ap-spin" /> Analisando áudio e projeto…
            </p>
          </div>
        )}
      </div>

      <form
        className="ap-chat-composer"
        onSubmit={(e) => {
          e.preventDefault()
          void submitText(input)
        }}
      >
        <textarea
          rows={2}
          value={input}
          disabled={disabled || sending || !effectiveProvider}
          placeholder={
            disabled
              ? 'Aguarde a operação atual terminar…'
              : 'Peça qualquer mudança: violino na música, câmera no StageSheet, legenda, vídeo, Flow/Comfy…'
          }
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              if (canSend) void submitText(input)
            }
          }}
        />
        <Button type="submit" disabled={!canSend} aria-label="Enviar comando para o Diretor IA">
          {sending ? <Loader2 size={14} className="ap-spin" /> : <Send size={14} />} Enviar
        </Button>
      </form>
    </div>
  )
}
