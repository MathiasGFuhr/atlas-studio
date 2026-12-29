import { useEffect, useRef, useSyncExternalStore } from 'react'
import { AlertCircle, Brain, Check, Loader2, RefreshCw, Send, Sparkles, Trash2, X } from 'lucide-react'
import { getAtlasApi } from '../../lib/api'
import type { PlaybackStore } from '../../lib/editor/playbackStore'
import type { PreviewAiProvider } from '../../../shared/atlasPreview/chat'
import { useConfirm } from '../../hooks/useConfirm'
import { displayImage, trackLabel, type PreviewProject, type PreviewReferenceJob, type PreviewScene } from '../../../shared/atlasPreview/contracts'
import { isReferenceDependentStale } from '../../../shared/atlasPreview/referenceConsistency'
import { composeVoiceAndText, type VoiceAudioMeta } from '../../../shared/voice/voiceInput'
import { useVoiceConversation } from '../../hooks/useVoiceConversation'
import { useVoiceRecorder } from '../../hooks/useVoiceRecorder'
import { VoiceConversationButton, VoiceConversationPanel } from '../voice/VoiceConversation'
import { VoiceAudioPlayer } from '../voice/VoiceAudioPlayer'
import { VoiceErrorNotice, VoiceRecordButton, VoiceRecordingBar } from '../voice/VoiceComposerControls'
import { Button, thumbUrl } from './controls'
import { ChatRequestStatus } from './ChatRequests'
import { RememberRule } from './RememberRule'
import { referenceCreating, sceneCreating } from './sceneRequest'
import type { PreviewAiChatSession } from './usePreviewAiChat'

const clock = (t: number) =>
  `${Math.floor(Math.max(0, t) / 60).toString().padStart(2, '0')}:${(Math.max(0, t) % 60).toFixed(2).padStart(5, '0')}`

const refStatusLabel: Record<PreviewReferenceJob['status'], string> = {
  waiting: 'Aguardando',
  queued: 'Na fila',
  running: 'Criando…',
  ready: 'Pronta',
  failed: 'Falhou',
  uncertain: 'Conferir no Flow',
}

interface PreviewAiChatPanelProps {
  chat: PreviewAiChatSession
  project: PreviewProject
  store: PlaybackStore
  surface?: 'visual' | 'scenes'
  selectedScene?: PreviewScene | undefined
  selectedReference?: PreviewReferenceJob | undefined
  focusSignal?: number
  disabled: boolean
  generateDisabled?: boolean
  referenceGenerateDisabled?: boolean
  /** Por que a IA só pode responder agora, sem alterar cenas/referências. */
  readOnlyReason?: string
  /** A cena selecionada tem mudanças no painel da cena que a IA ainda não vê. */
  unsavedScene?: boolean
  onFocusScene: (sceneId: string | undefined, startSec: number | undefined) => void
  /** Solta a cena para conversar sobre a música inteira. */
  onClearScene: () => void
  onSelectReference?: (key: string) => void
  onClearReference?: () => void
  onGenerateScenes: (sceneIds: string[]) => void
  onRegenerateReference?: (key: string) => void
}

export function PreviewAiChatPanel({
  chat,
  project,
  store,
  surface = 'scenes',
  selectedScene,
  selectedReference,
  focusSignal,
  disabled,
  generateDisabled,
  referenceGenerateDisabled,
  readOnlyReason,
  unsavedScene,
  onFocusScene,
  onClearScene,
  onSelectReference,
  onClearReference,
  onGenerateScenes,
  onRegenerateReference,
}: PreviewAiChatPanelProps) {
  const { messages, providers, readyProviders, effectiveProvider, setProvider, input, setInput, voiceDraft, setVoiceDraft, jobs, sending, loading, error, submit: submitText } = chat
  const { ask, dialog } = useConfirm()
  const voice = useVoiceRecorder()
  const threadRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const isVisual = surface === 'visual'
  const sceneImage = !isVisual && selectedScene ? displayImage(selectedScene) : undefined
  const activeReferenceImage = isVisual && selectedReference
    ? project.references.find((r) => r.id === (selectedReference.referenceId ?? selectedReference.historyReferenceIds?.at(-1)))
    : undefined
  const time = useSyncExternalStore(store.subscribe, store.getTime, store.getTime)

  useEffect(() => {
    const el = threadRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages.length, jobs.length])

  useEffect(() => {
    if (!focusSignal) return
    textareaRef.current?.focus()
  }, [focusSignal])

  const canSend = !disabled && !loading && !voice.isActive && Boolean(effectiveProvider) && input.trim().length > 0

  // A transcrição demora alguns segundos: o envio usa a revisão e o texto do momento em que ela termina.
  const submitTextRef = useRef(submitText)
  submitTextRef.current = submitText
  const inputTextRef = useRef(input)
  inputTextRef.current = input

  const conversation = useVoiceConversation({
    scopeKey: project.id,
    send: async (text, audio) => {
      const reply = await submitText(text, audio, true)
      return {
        text: reply?.text ?? '',
        needsClick: Boolean(reply?.recommendedGenerateSceneIds?.length || reply?.recommendedRegenerateRefKeys?.length),
      }
    },
  })

  async function handleVoiceStopToEdit() {
    const res = await voice.stopAndTranscribe()
    if (!res) return
    setInput((prev) => composeVoiceAndText(prev, res.text))
    if (res.audioPath) {
      setVoiceDraft((prev) => {
        if (prev && prev.path !== res.audioPath) {
          void getAtlasApi().voice.deleteClip(prev.path).catch(() => undefined)
        }
        return {
          path: res.audioPath!,
          durationSec: res.durationSec,
          ...(res.mimeType ? { mimeType: res.mimeType } : {}),
        }
      })
    }
    textareaRef.current?.focus()
  }

  async function handleVoiceSendDirect() {
    const res = await voice.stopAndTranscribe()
    if (!res) return
    const combined = composeVoiceAndText(inputTextRef.current, res.text)
    if (voiceDraft && voiceDraft.path !== res.audioPath) {
      void getAtlasApi().voice.deleteClip(voiceDraft.path).catch(() => undefined)
    }
    const voiceMeta: VoiceAudioMeta | null = res.audioPath
      ? {
          path: res.audioPath,
          durationSec: res.durationSec,
          ...(res.mimeType ? { mimeType: res.mimeType } : {}),
        }
      : null
    await submitTextRef.current(combined, voiceMeta)
  }

  function clearVoiceDraft() {
    if (!voiceDraft) return
    const p = voiceDraft.path
    setVoiceDraft(null)
    void getAtlasApi().voice.deleteClip(p).catch(() => undefined)
  }

  function handleClear() {
    if (sending || !messages.length) return
    ask({
      title: 'Apagar esta conversa?',
      message: 'O histórico do Chat IA deste projeto será apagado e não pode ser recuperado. As cenas e imagens não mudam.',
      confirmLabel: 'Apagar conversa',
      tone: 'danger',
      onConfirm: () => chat.clear(),
    })
  }

  const autoRefs = project.automation?.references ?? []
  const failedRef = autoRefs.find((r) => r.status === 'failed')
  const quickPrompts = isVisual
    ? selectedReference
      ? [
          ...(selectedReference.status === 'failed'
            ? [
                {
                  label: 'Corrigir falha e gerar de novo',
                  text: `A referência "${selectedReference.title}" falhou no Flow. Revise o prompt dela para ficar claro e cinematográfico e gere novamente.`,
                },
              ]
            : []),
          {
            label: 'Criar outra versão diferente',
            text: `Não gostei da referência "${selectedReference.title}". Crie uma nova versão claramente diferente e melhor, fiel ao estilo do artista e da música.`,
          },
          ...(['singer', 'singer2', 'duo', 'band'].includes(selectedReference.key)
            ? [
                {
                  label: 'Trocar o figurino',
                  text: `Troque o figurino de "${selectedReference.title}" por um visual novo e marcante, mantendo a identidade facial oficial do artista.`,
                },
              ]
            : [
                {
                  label: 'Mudar luz e acabamento',
                  text: `Ajuste o estilo visual, os materiais e a iluminação de "${selectedReference.title}" para ficar mais realista e cinematográfico.`,
                },
              ]),
          ...((selectedReference.historyReferenceIds?.length ?? 0) > 1
            ? [
                {
                  label: 'Voltar para a versão 1',
                  text: `Restaure a versão 1 de "${selectedReference.title}".`,
                },
              ]
            : []),
        ]
      : [
          ...(failedRef
            ? [
                {
                  label: `Corrigir ${failedRef.title}`,
                  text: `A referência "${failedRef.title}" falhou. Ajuste o prompt dela para evitar a falha e gere novamente.`,
                },
              ]
            : []),
          ...(autoRefs.some((r) => r.key === 'singer')
            ? [
                {
                  label: 'Trocar a roupa do cantor',
                  text: 'Não gostei da roupa do cantor. Proponha um figurino novo, autoral e fiel ao estilo dele, e gere a nova referência.',
                },
              ]
            : []),
          ...(autoRefs.some((r) => r.key === 'stage')
            ? [
                {
                  label: 'Mudar o cenário / palco',
                  text: 'Troque o estilo do palco / cenário vazio deixando mais cinematográfico e realista, coerente com a música.',
                },
              ]
            : []),
          ...(autoRefs.some((r) => r.key === 'band')
            ? [
                {
                  label: 'Ajustar o visual da banda',
                  text: 'Ajuste o figurino da banda na referência BandSheet para ficar mais harmônico com o cantor e gere novamente.',
                },
              ]
            : []),
        ]
    : [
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
      {dialog}
      <div className="ap-chat-bar">
        <label className="ap-chat-provider">
          <span className="sr-only">Provedor de IA</span>
          <select
            aria-label="Provedor de IA"
            value={effectiveProvider}
            disabled={loading || readyProviders.length === 0}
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
            onClick={handleClear}
          >
            <Trash2 size={14} />
          </Button>
        )}
      </div>

      {isVisual && autoRefs.length > 0 && onSelectReference && onClearReference && (
        <div className="ap-chat-ref-strip" role="group" aria-label="Escolher referência para conversar">
          <button
            type="button"
            className={'ap-chat-ref-pill' + (!selectedReference ? ' active' : '')}
            aria-pressed={!selectedReference}
            onClick={onClearReference}
          >
            Todo o visual
          </button>
          {autoRefs.map((refJob) => {
            const stale = isReferenceDependentStale(autoRefs, refJob)
            const failed = refJob.status === 'failed' || stale
            const active = selectedReference?.key === refJob.key
            return (
              <button
                key={refJob.key}
                type="button"
                className={'ap-chat-ref-pill' + (active ? ' active' : '') + (failed ? ' bad' : '')}
                aria-pressed={active}
                title={`${refJob.title} · ${stale ? 'Desatualizada' : refStatusLabel[refJob.status]}`}
                onClick={() => onSelectReference(refJob.key)}
              >
                {refJob.title}
              </button>
            )
          })}
        </div>
      )}

      {!isVisual && !selectedScene && (
        <div className="ap-chat-context" aria-label="Contexto atual da timeline">
          <span className="ap-chat-context-time">Agulha {clock(time)}</span>
          <span className="ap-chat-context-scene">Clique numa cena para falar sobre ela</span>
        </div>
      )}

      {readOnlyReason && <p className="ap-chat-note" role="status">{readOnlyReason}</p>}

      {error && (
        <div role="alert" className="ap-chat-error">
          <AlertCircle size={14} />
          <span>{error}</span>
        </div>
      )}

      {!loading && readyProviders.length === 0 && (
        <p className="ap-chat-hint">
          {isVisual
            ? 'Conecte Codex, Claude ou Antigravity em Configurações para ajustar e trocar referências por chat.'
            : 'Conecte Codex, Claude ou Antigravity em Configurações para dirigir e editar a timeline por chat.'}
        </p>
      )}

      <div className="ap-chat-thread" ref={threadRef}>
        {loading ? (
          <p className="ap-chat-empty">
            <Loader2 size={14} className="ap-spin" /> Carregando conversa…
          </p>
        ) : messages.length === 0 && !jobs.length ? (
          <div className="ap-chat-welcome">
            <p>
              {isVisual
                ? 'Converse com a IA para trocar qualquer imagem do Visual que você não gostar: figurino do cantor, banda, cenário, objetos ou ângulos do palco. Clique numa referência ou peça direto.'
                : 'Acesso total ao projeto: áudio e análise espectral, legenda, letra, StageSheet/câmeras, cenas, referências, vídeo e configurações Comfy/Flow. Peça qualquer ajuste em linguagem natural.'}
            </p>
            <div className="ap-chat-suggestions">
              {quickPrompts.map((item) => (
                <button
                  key={item.label}
                  type="button"
                  className="ap-chat-chip"
                  disabled={disabled || !effectiveProvider}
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
            const sceneActionDisabled = (generateDisabled ?? disabled) || jobs.some((j) => j.status !== 'failed' && (!j.sceneId || genIds.includes(j.sceneId)))
            const refActionDisabled = (referenceGenerateDisabled ?? generateDisabled ?? disabled) || jobs.some((j) => j.status !== 'failed' && (!j.referenceKey || refKeys.some((r) => r.key === j.referenceKey)))
            return (
              <div key={msg.id} className={'ap-chat-msg ap-chat-msg-' + msg.role}>
                <div className="ap-chat-msg-head">
                  <span>{msg.role === 'user' ? 'Você' : `Diretor IA${msg.provider ? ` · ${msg.provider}` : ''}`}</span>
                </div>
                {msg.reference ? (
                  <button
                    type="button"
                    className="ap-chat-msg-scene"
                    title="Focar esta referência"
                    disabled={!onSelectReference || !autoRefs.some((r) => r.key === msg.reference!.key)}
                    onClick={() => onSelectReference?.(msg.reference!.key)}
                  >
                    {msg.reference.title}
                  </button>
                ) : null}
                {msg.scene ? (
                  <button
                    type="button"
                    className="ap-chat-msg-scene"
                    title="Ir para esta cena"
                    disabled={!project.scenes.some((s) => s.id === msg.scene!.id)}
                    onClick={() => onFocusScene(msg.scene!.id, msg.scene!.start)}
                  >
                    {msg.scene.title} · {clock(msg.scene.start)}
                  </button>
                ) : null}
                {msg.voiceAudio ? <VoiceAudioPlayer audio={msg.voiceAudio} variant="bubble" /> : null}
                <p className="ap-chat-msg-text">{msg.text}</p>
                {msg.role === 'user' && <RememberRule text={msg.text} project={project} />}
                {msg.usedMemories ? (
                  <p className="ap-chat-memory"><Brain size={12} /> {msg.usedMemories === 1 ? '1 regra do Atlas Neural considerada' : `${msg.usedMemories} regras do Atlas Neural consideradas`}</p>
                ) : null}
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
                      <Button disabled={sceneActionDisabled} onClick={() => onGenerateScenes(genIds)}>
                        <RefreshCw size={13} /> Gerar imagem no Flow ({genIds.length})
                      </Button>
                    )}
                    {onRegenerateReference &&
                      refKeys.map((refItem) => (
                        <Button
                          key={refItem.key}
                          secondary
                          disabled={refActionDisabled}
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
        {jobs.map((job) => {
          const target = job.sceneId ? project.scenes.find((s) => s.id === job.sceneId) : undefined
          const targetRef = job.referenceKey ? autoRefs.find((r) => r.key === job.referenceKey) : undefined
          return (
            <div key={job.id} className="ap-chat-msg ap-chat-msg-user">
              <div className="ap-chat-msg-head"><span>Você</span></div>
              {targetRef && (
                <button
                  type="button"
                  className="ap-chat-msg-scene"
                  title="Focar esta referência"
                  disabled={!onSelectReference}
                  onClick={() => onSelectReference?.(targetRef.key)}
                >
                  {targetRef.title}
                </button>
              )}
              {target && (
                <button type="button" className="ap-chat-msg-scene" title="Ir para esta cena" onClick={() => onFocusScene(target.id, target.start)}>
                  {target.title} · {clock(target.start)}
                </button>
              )}
              <p className="ap-chat-msg-text">{job.text}</p>
              <ChatRequestStatus job={job} chat={chat} creating={Boolean((target && sceneCreating(target)) || (targetRef && referenceCreating(targetRef)))} />
            </div>
          )
        })}
      </div>

      <form
        className="ap-chat-composer"
        onSubmit={(e) => {
          e.preventDefault()
          void submitText(input)
        }}
      >
        {isVisual && selectedReference && (
          <div className="ap-chat-target" role="group" aria-label="Referência desta conversa">
            {activeReferenceImage && <img src={thumbUrl(activeReferenceImage.url, 360)} alt="" />}
            <div className="ap-chat-target-text">
              <span title={selectedReference.title}>Falando de <strong>{selectedReference.title}</strong></span>
              <span>
                {isReferenceDependentStale(autoRefs, selectedReference) ? 'Desatualizada' : refStatusLabel[selectedReference.status]}
              </span>
            </div>
            {onClearReference && (
              <button
                type="button"
                aria-label="Falar de todo o visual"
                title="Soltar a referência e falar de todo o visual"
                onClick={onClearReference}
              >
                <X size={14} />
              </button>
            )}
          </div>
        )}
        {!isVisual && selectedScene && (
          <div className="ap-chat-target" role="group" aria-label="Cena desta conversa">
            {sceneImage && <img src={sceneImage.url} alt="" />}
            <div className="ap-chat-target-text">
              <span title={selectedScene.title}>Falando de <strong>{selectedScene.title}</strong></span>
              <span>
                {trackLabel(selectedScene.track)} · {clock(selectedScene.start)}–{clock(selectedScene.end)}
              </span>
              {unsavedScene && <span className="ap-chat-target-unsaved">Texto editado ainda não usado</span>}
            </div>
            <button
              type="button"
              aria-label="Falar da música inteira"
              title="Soltar a cena e falar da música inteira"
              onClick={onClearScene}
            >
              <X size={14} />
            </button>
          </div>
        )}
        <VoiceErrorNotice message={voice.error} onDismiss={voice.clearError} />
        {voiceDraft ? (
          <VoiceAudioPlayer
            audio={voiceDraft}
            variant="draft"
            label="Áudio gravado"
            onRemove={clearVoiceDraft}
          />
        ) : null}
        <VoiceRecordingBar
          status={voice.status}
          elapsedSec={voice.elapsedSec}
          levels={voice.levels}
          compact
          canSendDirect={!disabled && Boolean(effectiveProvider)}
          onCancel={voice.cancelRecording}
          onStopToEdit={() => void handleVoiceStopToEdit()}
          onSendDirect={() => void handleVoiceSendDirect()}
        />
        <VoiceConversationPanel conversation={conversation} />
        <textarea
          ref={textareaRef}
          rows={2}
          value={input}
          disabled={disabled || !effectiveProvider}
          placeholder={
            disabled
              ? 'Aguarde a operação atual terminar…'
              : isVisual
                ? selectedReference
                  ? `O que mudar em "${selectedReference.title}"? Ex.: troca a roupa, muda a cor, faz outra…`
                  : 'Peça para trocar qualquer referência: roupa do cantor, banda, cenário, objetos…'
                : selectedScene
                  ? 'O que mudar nesta cena? Ex.: tira o violão, deixa mais escuro…'
                  : 'Escreva ou grave um áudio: violino na música, câmera no StageSheet, legenda, vídeo…'
          }
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              if (canSend) void submitText(input)
            }
          }}
        />
        <div className="ap-chat-composer-actions">
          {!voice.isActive && !conversation.isActive ? (
            <>
              <VoiceRecordButton
                size="icon"
                disabled={disabled || loading || !effectiveProvider}
                onClick={() => void voice.startRecording()}
              />
              <VoiceConversationButton
                conversation={conversation}
                disabled={disabled || sending || loading || !effectiveProvider}
              />
            </>
          ) : null}
          <Button type="submit" disabled={!canSend} aria-label="Enviar comando para o Diretor IA">
            <Send size={14} /> Enviar
          </Button>
        </div>
      </form>
    </div>
  )
}
