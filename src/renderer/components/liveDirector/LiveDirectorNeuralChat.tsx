import { useEffect, useRef, useState } from 'react'
import { Check, Loader2, Plus, SendHorizontal } from 'lucide-react'
import type {
  NeuralChatMemoryProposal,
  NeuralChatMessage,
  NeuralChatProvider,
  NeuralChatSnapshot,
  NeuralScopeTarget,
} from '@shared/neural/contracts'
import { composeVoiceAndText, type VoiceAudioMeta } from '@shared/voice/voiceInput'
import { useVoiceConversation } from '../../hooks/useVoiceConversation'
import { useVoiceRecorder } from '../../hooks/useVoiceRecorder'
import { getAtlasApi } from '../../lib/api'
import { cleanVoiceError } from '../../lib/voice/micErrors'
import { VoiceAudioPlayer } from '../voice/VoiceAudioPlayer'
import { VoiceErrorNotice, VoiceRecordButton, VoiceRecordingBar } from '../voice/VoiceComposerControls'
import { VoiceConversationButton, VoiceConversationPanel } from '../voice/VoiceConversation'

const VISIBLE_MESSAGES = 6

/** Memória mais próxima deste show que a conta pode usar: o projeto, senão a memória pessoal. */
export function pickLiveDirectorChatTarget(
  targets: readonly NeuralScopeTarget[],
  projectId: string,
): Pick<NeuralScopeTarget, 'scope' | 'id' | 'label'> {
  return (
    targets.find((item) => item.scope === 'project' && item.id === projectId) ?? {
      scope: 'user',
      id: null,
      label: 'Minha memória',
    }
  )
}

/** Conversa com o Atlas Neural dentro do Live Director. É a mesma conversa da tela Atlas Neural. */
export function LiveDirectorNeuralChat({
  accountId,
  projectId,
  disabled,
  onMemoryChanged,
}: {
  accountId: string
  projectId: string
  disabled: boolean
  onMemoryChanged: () => void
}) {
  const api = getAtlasApi()
  const [snapshot, setSnapshot] = useState<NeuralChatSnapshot | null>(null)
  const [input, setInput] = useState('')
  const [voiceDraft, setVoiceDraft] = useState<VoiceAudioMeta | null>(null)
  const [sending, setSending] = useState(false)
  const [savingId, setSavingId] = useState<string | null>(null)
  const [selectedProviderId, setSelectedProviderId] = useState<NeuralChatProvider | null>(null)
  const [error, setError] = useState('')
  const voice = useVoiceRecorder()
  const threadRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    let alive = true
    setSnapshot(null)
    setError('')
    void api.neural
      .getChat({ expectedAccountId: accountId })
      .then((next) => {
        if (alive) setSnapshot(next)
      })
      .catch((err) => {
        if (alive) setError(cleanVoiceError(err, 'Não foi possível carregar a conversa.'))
      })
    return () => {
      alive = false
    }
  }, [accountId, api])

  const messages = (snapshot?.messages ?? []).slice(-VISIBLE_MESSAGES)
  const readyProviders = (snapshot?.providers ?? []).filter((item) => item.ready)
  const provider =
    (selectedProviderId ? readyProviders.find((item) => item.id === selectedProviderId) : null) ??
    readyProviders.find((item) => item.id === 'antigravity') ??
    readyProviders[0] ??
    null
  const target = pickLiveDirectorChatTarget(snapshot?.targets ?? [], projectId)
  const blocked = disabled || sending || !provider

  useEffect(() => {
    const el = threadRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [snapshot?.messages.length, sending])

  async function request(text: string, voiceAudio: VoiceAudioMeta | null): Promise<NeuralChatMessage | undefined> {
    if (!provider) throw new Error('Conecte Codex, Claude ou Antigravity em Configurações para conversar.')
    if (disabled || sending) throw new Error('Aguarde a operação atual terminar e tente de novo.')
    setSending(true)
    setError('')
    try {
      const result = await api.neural.sendChat({
        expectedAccountId: accountId,
        mode: 'ai',
        provider: provider.id,
        scope: target.scope,
        targetId: target.id,
        text,
        action: 'chat',
        ...(voiceAudio ? { voiceAudio } : {}),
      })
      setSnapshot(result.chat)
      if (result.memoryChanged) onMemoryChanged()
      return result.chat.messages.filter((item) => item.role === 'assistant').at(-1)
    } finally {
      setSending(false)
    }
  }

  async function submit(rawText: string, voiceAudio: VoiceAudioMeta | null) {
    const text = rawText.trim()
    if (!text) return
    setInput('')
    setVoiceDraft(null)
    try {
      await request(text, voiceAudio)
    } catch (err) {
      setInput((current) => current || text)
      setVoiceDraft(voiceAudio)
      setError(cleanVoiceError(err, 'Não foi possível enviar a mensagem.'))
    }
  }

  const conversation = useVoiceConversation({
    scopeKey: `${accountId}:${projectId}`,
    send: async (text, audio) => ({ text: (await request(text, audio))?.text ?? '' }),
  })

  async function finishRecording(sendNow: boolean) {
    const result = await voice.stopAndTranscribe()
    if (!result) return
    const audio: VoiceAudioMeta | null = result.audioPath
      ? {
          path: result.audioPath,
          durationSec: result.durationSec,
          ...(result.mimeType ? { mimeType: result.mimeType } : {}),
        }
      : null
    if (voiceDraft) void api.voice.deleteClip(voiceDraft.path).catch(() => undefined)
    const text = composeVoiceAndText(input, result.text)
    if (sendNow) {
      await submit(text, audio)
      return
    }
    setInput(text)
    setVoiceDraft(audio)
    inputRef.current?.focus()
  }

  async function saveProposal(message: NeuralChatMessage, proposal: NeuralChatMemoryProposal) {
    if (savingId || sending) return
    setSavingId(proposal.id)
    setError('')
    try {
      const result = await api.neural.saveChatMemory({
        expectedAccountId: accountId,
        messageId: message.id,
        proposalId: proposal.id,
        scope: proposal.scope,
        targetId: proposal.targetId,
        title: proposal.title,
        category: proposal.category,
        text: proposal.text,
        confirmImmediately: true,
      })
      setSnapshot(result.chat)
      onMemoryChanged()
    } catch (err) {
      setError(cleanVoiceError(err, 'Não foi possível salvar esta memória.'))
    } finally {
      setSavingId(null)
    }
  }

  return (
    <section className="space-y-2.5" aria-labelledby="live-director-neural-chat-title">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id="live-director-neural-chat-title" className="text-body-sm font-semibold text-text">
            Conversar com o Atlas Neural
          </h3>
          <p className="text-xs text-muted">
            Escreva, mande um áudio ou converse por voz. Memória usada: {target.label}. Nada vira regra sem o seu clique.
          </p>
        </div>
        {snapshot && snapshot.providers.length > 0 ? (
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-input px-2 py-1 text-xs text-text">
            <span className="text-muted">IA</span>
            <select
              aria-label="Escolher IA do chat Neural no Live Director"
              value={provider?.id ?? ''}
              disabled={sending || readyProviders.length === 0}
              onChange={(event) => {
                const next = event.target.value as NeuralChatProvider | ''
                if (next) setSelectedProviderId(next)
              }}
              className="bg-transparent font-medium text-text focus:outline-none disabled:opacity-60"
            >
              {readyProviders.length === 0 ? <option value="" className="bg-surface text-text">Nenhuma conectada</option> : null}
              {snapshot.providers.map((item) => (
                <option key={item.id} value={item.id} disabled={!item.ready} className="bg-surface text-text">
                  {item.ready ? item.label : `${item.label} (indisponível)`}
                </option>
              ))}
            </select>
          </label>
        ) : null}
      </div>

      {error ? (
        <p role="alert" className="rounded-xl bg-danger/10 px-3.5 py-2.5 text-xs text-danger">
          {error}
        </p>
      ) : null}
      {snapshot && !provider ? (
        <p className="text-xs text-muted">Conecte Codex, Claude ou Antigravity em Configurações para conversar.</p>
      ) : null}

      {messages.length > 0 || sending ? (
        <div
          ref={threadRef}
          tabIndex={0}
          role="log"
          aria-label="Conversa com o Atlas Neural"
          className="max-h-72 space-y-2 overflow-y-auto rounded-xl bg-card p-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70"
        >
          {messages.map((message) => (
            <article key={message.id} className="space-y-1.5 text-xs leading-relaxed">
              <p className="font-semibold text-muted">{message.role === 'user' ? 'Você' : 'Atlas Neural'}</p>
              {message.voiceAudio ? <VoiceAudioPlayer audio={message.voiceAudio} /> : null}
              <p className="whitespace-pre-wrap break-words text-text">{message.text}</p>
              {message.proposals?.map((proposal) => (
                <div key={proposal.id} className="flex items-start justify-between gap-2 rounded-lg bg-elevated p-2.5">
                  <div className="min-w-0">
                    <p className="font-semibold text-text">{proposal.title}</p>
                    <p className="text-muted">{proposal.text}</p>
                  </div>
                  {proposal.savedMemoryId ? (
                    <span className="inline-flex shrink-0 items-center gap-1 text-success">
                      <Check className="h-3 w-3" aria-hidden="true" />
                      Salva
                    </span>
                  ) : (
                    <button
                      type="button"
                      className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-card px-2.5 font-medium text-text hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45"
                      disabled={disabled || sending || savingId !== null}
                      onClick={() => void saveProposal(message, proposal)}
                    >
                      <Plus className="h-3 w-3" aria-hidden="true" />
                      Salvar regra
                    </button>
                  )}
                </div>
              ))}
            </article>
          ))}
          {sending ? (
            <p className="flex items-center gap-2 text-xs text-muted">
              <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
              Pensando…
            </p>
          ) : null}
        </div>
      ) : null}

      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault()
          if (!blocked && !voice.isActive) void submit(input, voiceDraft)
        }}
      >
        <VoiceErrorNotice message={voice.error} onDismiss={voice.clearError} />
        {voiceDraft ? (
          <VoiceAudioPlayer
            audio={voiceDraft}
            variant="draft"
            label="Áudio gravado"
            disabled={sending}
            onRemove={() => {
              void api.voice.deleteClip(voiceDraft.path).catch(() => undefined)
              setVoiceDraft(null)
            }}
          />
        ) : null}
        <VoiceRecordingBar
          status={voice.status}
          elapsedSec={voice.elapsedSec}
          levels={voice.levels}
          compact
          canSendDirect={!blocked}
          onCancel={voice.cancelRecording}
          onStopToEdit={() => void finishRecording(false)}
          onSendDirect={() => void finishRecording(true)}
        />
        <VoiceConversationPanel conversation={conversation} />
        <textarea
          ref={inputRef}
          rows={2}
          aria-label="Mensagem para o Atlas Neural"
          className="min-h-9 w-full rounded-lg border border-border-soft bg-input px-3 py-2 text-body-sm text-text placeholder:text-muted-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45"
          value={input}
          disabled={blocked || voice.isTranscribing}
          placeholder="Pergunte ou conte uma ideia para este show…"
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault()
              event.currentTarget.form?.requestSubmit()
            }
          }}
        />
        <div className="flex items-center justify-end gap-1.5">
          {!voice.isActive && !conversation.isActive ? (
            <>
              <VoiceRecordButton disabled={blocked} onClick={() => void voice.startRecording()} />
              <VoiceConversationButton conversation={conversation} disabled={blocked} />
            </>
          ) : null}
          <button
            type="submit"
            className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-accent px-3.5 text-body-sm font-semibold text-on-accent hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45"
            disabled={blocked || voice.isActive || !input.trim()}
          >
            <SendHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
            Enviar
          </button>
        </div>
      </form>
    </section>
  )
}
