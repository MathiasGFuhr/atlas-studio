import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  FileText,
  Image as ImageIcon,
  MessageSquarePlus,
  Music,
  Paperclip,
  MoreVertical,
  Pencil,
  SendHorizontal,
  Trash2,
  X,
} from 'lucide-react'
import type {
  ChatAgentId,
  ChatAgentStatusSnapshot,
  ChatAttachment,
  ChatConversation,
  ChatMessage,
  ChatProgressEvent,
} from '@shared/chat/types'
import type { Project } from '@shared/types'
import { getAtlasApi } from '../lib/api'
import { cn } from '../lib/utils'
import { Button } from '../components/Button'
import { ConfirmDialog } from '../components/Modal'
import { ChatActionCards } from '../components/chat/ChatActionCards'
import { ChatAgentBar } from '../components/chat/ChatAgentBar'
import { VoiceAudioPlayer } from '../components/voice/VoiceAudioPlayer'
import {
  VoiceErrorNotice,
  VoiceRecordButton,
  VoiceRecordingBar,
} from '../components/voice/VoiceComposerControls'
import { VoiceConversationButton, VoiceConversationPanel } from '../components/voice/VoiceConversation'
import { useVoiceConversation } from '../hooks/useVoiceConversation'
import { useVoiceRecorder } from '../hooks/useVoiceRecorder'
import { composeVoiceAndText, type VoiceAudioMeta } from '@shared/voice/voiceInput'
import { useAgentModels } from '../hooks/useAgentModels'
import { notifyProjectsChanged } from '../lib/projectEvents'
import { notifyChannelsChanged } from '../lib/channelEvents'
import { notifyTasksChanged } from '../lib/taskEvents'
import { notifyPromptsChanged } from '../lib/promptEvents'
import { atlasAiProviderLabel } from '@shared/ai/providers'
import { onSettingsChanged } from '../lib/settingsEvents'
import { useToast } from '../components/Toast'

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

function agentLabel(agent: ChatAgentId | null) {
  if (!agent) return 'Você'
  return atlasAiProviderLabel(agent)
}

function attachmentIcon(kind: ChatAttachment['kind']) {
  if (kind === 'image') return ImageIcon
  if (kind === 'audio') return Music
  return FileText
}

export function ChatPage({
  variant = 'page',
  launchProjectId = null,
  launchConversationId = null,
  onClose,
  onLaunchConsumed,
  onResetSize,
}: {
  variant?: 'page' | 'dock'
  launchProjectId?: string | null
  launchConversationId?: string | null
  onClose?: () => void
  onLaunchConsumed?: () => void
  onResetSize?: () => void
}) {
  const api = getAtlasApi()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { push, pushError } = useToast()

  const [conversations, setConversations] = useState<ChatConversation[]>([])
  const [activeId, setActiveId] = useState<string | null>(null)
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [actionLogs, setActionLogs] = useState<{ createdAt: string; summary: string }[]>([])
  const [agent, setAgent] = useState<ChatAgentId>('antigravity')
  const [modelOverride, setModelOverride] = useState<string | null>(null)
  const [effortOverride, setEffortOverride] = useState<string | null>(null)
  const [agentStatus, setAgentStatus] = useState<ChatAgentStatusSnapshot | null>(null)
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [confirming, setConfirming] = useState(false)
  const [progress, setProgress] = useState<ChatProgressEvent | null>(null)
  const [useProjectContext, setUseProjectContext] = useState(false)
  const [contextProject, setContextProject] = useState<Project | null>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  const [sizeMenuOpen, setSizeMenuOpen] = useState(false)
  const sizeMenuRef = useRef<HTMLDivElement>(null)
  const [renameValue, setRenameValue] = useState('')
  const [attachments, setAttachments] = useState<ChatAttachment[]>([])
  const [voiceDraft, setVoiceDraft] = useState<VoiceAudioMeta | null>(null)
  const voice = useVoiceRecorder()
  /** Muda quando o usuário abre outra conversa; o primeiro envio de uma conversa nova não conta. */
  const [conversationEpoch, setConversationEpoch] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const { bundle, loading } = useAgentModels()
  const bootstrapped = useRef(false)
  const launchPending = useRef(Boolean(launchProjectId || launchConversationId))
  launchPending.current = Boolean(launchProjectId || launchConversationId)

  const loadList = useCallback(async () => {
    const list = await api.chat.listConversations()
    setConversations(list)
    return list
  }, [api])

  /** Conversa que o usuário pediu por último; respostas de outras são descartadas. */
  const viewingRef = useRef<string | null>(null)
  /** Conversa de origem do envio em andamento (undefined = nenhum envio). */
  const sendingFromRef = useRef<string | null | undefined>(undefined)

  const loadConversation = useCallback(
    async (id: string, options?: { fromSend?: boolean }) => {
      if (viewingRef.current !== id && !options?.fromSend) setConversationEpoch((n) => n + 1)
      viewingRef.current = id
      const detail = await api.chat.getConversation(id)
      if (!detail || viewingRef.current !== id) return
      setActiveId(id)
      setMessages(detail.messages)
      setActionLogs(detail.actionLogs.map((item) => ({ createdAt: item.createdAt, summary: item.summary })))
      setUseProjectContext(detail.conversation.useProjectContext)
      if (detail.conversation.lastAgent) setAgent(detail.conversation.lastAgent)
      setModelOverride(detail.conversation.modelOverride)
      setEffortOverride(detail.conversation.effortOverride)
      if (detail.conversation.projectId) {
        const project = await api.projects.get(detail.conversation.projectId)
        if (viewingRef.current !== id) return
        setContextProject(project)
      } else {
        setContextProject(null)
      }
    },
    [api],
  )

  useEffect(() => {
    if (bootstrapped.current) return
    bootstrapped.current = true
    void (async () => {
      const status = await api.chat.agentStatus()
      setAgentStatus(status)
      const preferredDefault = await api.settings
        .get()
        .then((s) => s?.defaultAtlasAiProvider ?? 'antigravity')
        .catch(() => 'antigravity' as const)
      const ready =
        (preferredDefault ? status.agents.find((item) => item.id === preferredDefault && item.ready) : null) ??
        status.agents.find((item) => item.id === 'antigravity' && item.ready) ??
        status.agents.find((item) => item.ready)
      if (ready) setAgent(ready.id)

      const list = await loadList()
      if (list[0] && !launchPending.current && !viewingRef.current) await loadConversation(list[0].id)
    })().catch((error) => pushError(error, 'Não foi possível carregar as conversas.'))
  }, [api, loadConversation, loadList, pushError])

  useEffect(() => {
    if (!sizeMenuOpen) return
    function onPointer(event: MouseEvent) {
      if (sizeMenuRef.current && !sizeMenuRef.current.contains(event.target as Node)) {
        setSizeMenuOpen(false)
      }
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') setSizeMenuOpen(false)
    }
    document.addEventListener('mousedown', onPointer)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onPointer)
      document.removeEventListener('keydown', onKey)
    }
  }, [sizeMenuOpen])

  useEffect(() => {
    if (!launchProjectId && !launchConversationId) return
    let cancelled = false
    void (async () => {
      let targetId = launchConversationId
      if (targetId) {
        const detail = await api.chat.getConversation(targetId)
        if (!detail || (launchProjectId && detail.conversation.projectId !== launchProjectId)) throw new Error('Conversa não pertence a este projeto.')
      } else if (launchProjectId) {
        const project = await api.projects.get(launchProjectId)
        if (!project) throw new Error('Projeto não encontrado.')
        if (cancelled) return
        const created = await api.chat.createConversation({ title: project.name, projectId: launchProjectId, useProjectContext: true })
        targetId = created.id
      }
      if (cancelled || !targetId) return
      await loadList()
      if (cancelled) return
      await loadConversation(targetId)
      if (!cancelled) onLaunchConsumed?.()
    })().catch((error) => {
      if (!cancelled) { pushError(error, 'Não foi possível abrir a conversa do projeto.'); onLaunchConsumed?.() }
    })
    return () => { cancelled = true }
  }, [api, launchProjectId, launchConversationId, loadConversation, loadList, onLaunchConsumed, pushError])

  useEffect(() => {
    return api.chat.onProgress((event) => {
      const origin = sendingFromRef.current
      if (origin === undefined || viewingRef.current !== origin) return
      setProgress(event.phase === 'done' ? null : event)
    })
  }, [api])

  useEffect(() => {
    const refresh = () => {
      void api.chat
        .agentStatus()
        .then(setAgentStatus)
        .catch((error) => console.error('[atlas] falha ao atualizar status dos agentes', error))
    }
    const offCodex = api.codex.onAuthStateChanged(refresh)
    const offAgy = api.antigravity.onAuthStateChanged(refresh)
    const offClaude = api.claude?.onAuthStateChanged ? api.claude.onAuthStateChanged(refresh) : () => undefined
    const offSettings = onSettingsChanged(refresh)
    return () => {
      offCodex()
      offAgy()
      offClaude()
      offSettings()
    }
  }, [api])

  useEffect(() => {
    const el = listRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [messages, progress, sending])

  const lastAssistant = [...messages].reverse().find((item) => item.role === 'assistant')

  const selectedStatus = agentStatus?.agents.find((item) => item.id === agent)
  const agentSnapshot =
    agent === 'codex' || agent === 'antigravity' || agent === 'claude'
      ? (bundle[agent] ?? null)
      : null
  const agentLoading =
    agent === 'codex' || agent === 'antigravity' || agent === 'claude'
      ? Boolean(loading[agent])
      : false

  async function persistConversationPatch(patch: {
    lastAgent?: ChatAgentId | null
    modelOverride?: string | null
    effortOverride?: string | null
  }) {
    if (!activeId) return
    await api.chat.setContext(activeId, patch)
    await loadList()
  }

  async function changeAgent(next: ChatAgentId) {
    setAgent(next)
    await persistConversationPatch({ lastAgent: next })
  }

  async function changeModelOverride(value: string) {
    const next = value.trim() || null
    setModelOverride(next)
    await persistConversationPatch({ modelOverride: next })
  }

  async function changeEffortOverride(value: string) {
    const next = value.trim() || null
    setEffortOverride(next)
    await persistConversationPatch({ effortOverride: next })
  }

  async function startNewConversation() {
    const created = await api.chat.createConversation({
      projectId: useProjectContext ? contextProject?.id ?? null : null,
      useProjectContext: Boolean(useProjectContext && contextProject),
      lastAgent: agent,
      modelOverride: null,
      effortOverride: null,
    })
    setModelOverride(null)
    setEffortOverride(null)
    await loadList()
    await loadConversation(created.id)
  }

  const [removing, setRemoving] = useState<{ id: string; title: string } | null>(null)

  async function send(override?: { text?: string; voiceAudio?: VoiceAudioMeta | null; spoken?: boolean }) {
    // Na conversa por voz o rascunho digitado fica intacto e a falha aparece no painel de voz.
    const spoken = override?.spoken === true
    const text = (override?.text ?? draft).trim()
    const effectiveVoice = override?.voiceAudio !== undefined ? override.voiceAudio : voiceDraft
    const voiceAttachment: ChatAttachment[] = effectiveVoice
      ? [
          {
            name: 'Áudio de voz',
            path: effectiveVoice.path,
            kind: 'audio',
            size: 0,
            durationSec: effectiveVoice.durationSec,
            isVoiceNote: true,
          },
        ]
      : []
    const pendingAttachments = [...attachments, ...voiceAttachment]
    if (spoken && sending) throw new Error('Aguarde a resposta anterior terminar e tente de novo.')
    if ((!text && pendingAttachments.length === 0) || sending) return
    if (selectedStatus && !selectedStatus.ready) {
      if (spoken) throw new Error(`${selectedStatus.label} está indisponível.`)
      push(`${selectedStatus.label} está indisponível.`, 'error')
      return
    }
    setSending(true)
    if (!spoken) {
      setDraft('')
      setVoiceDraft(null)
    }
    const previousAttachments = attachments
    const origin = activeId
    sendingFromRef.current = origin
    setAttachments([])
    try {
      const result = await api.chat.sendMessage({
        conversationId: activeId ?? undefined,
        agent,
        text,
        attachments: pendingAttachments,
        modelOverride,
        effortOverride,
        context: {
          useProjectContext: Boolean(useProjectContext && contextProject),
          projectId: contextProject?.id ?? null,
          projectName: contextProject?.name ?? null,
          projectType: contextProject?.projectType ?? null,
          viewPath: variant === 'dock' ? 'chat-dock' : '/chat',
        },
      })
      notifyFromActions(result.assistantMessage)
      await loadList()
      // Se o usuário abriu outra conversa durante o envio, não o arrasta de volta.
      if (viewingRef.current === origin) {
        setActiveId(result.conversation.id)
        await loadConversation(result.conversation.id, { fromSend: true })
      }
      return result.assistantMessage
    } catch (error) {
      if (!spoken) pushError(error, 'Não foi possível enviar a mensagem.')
      if (viewingRef.current === origin) {
        setAttachments(previousAttachments)
        if (effectiveVoice && !spoken) setVoiceDraft(effectiveVoice)
        if (!spoken) setDraft((current) => current || text)
      }
      // A mensagem pode ter sido gravada antes da falha: a lista mostra a conversa que já existe.
      await loadList().catch(() => undefined)
      if (spoken) throw error
    } finally {
      sendingFromRef.current = undefined
      setSending(false)
      setProgress(null)
      if (!spoken) textareaRef.current?.focus()
    }
  }

  const conversation = useVoiceConversation({
    scopeKey: `${pathname}#${conversationEpoch}`,
    approvalPending: Boolean(lastAssistant?.pendingConfirmation),
    send: async (text, audio) => {
      const reply = await send({ text, voiceAudio: audio, spoken: true })
      return { text: reply?.content ?? '', needsClick: Boolean(reply?.pendingConfirmation) }
    },
  })

  // O chat flutuante continua aberto ao trocar de tela, mas o microfone não: a gravação vira rascunho.
  const releaseRecorderRef = useRef<() => void>(() => undefined)
  releaseRecorderRef.current = () => {
    if (voice.isRecording) void handleVoiceStopToEdit()
    else if (voice.status === 'requesting') voice.cancelRecording()
  }
  useEffect(() => () => releaseRecorderRef.current(), [pathname])

  async function handleVoiceStopToEdit() {
    const res = await voice.stopAndTranscribe()
    if (!res) return
    setDraft((prev) => composeVoiceAndText(prev, res.text))
    if (res.audioPath) {
      setVoiceDraft((prev) => {
        if (prev && prev.path !== res.audioPath) {
          void api.voice.deleteClip(prev.path).catch(() => undefined)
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
    const combined = composeVoiceAndText(draft, res.text)
    if (voiceDraft && voiceDraft.path !== res.audioPath) {
      void api.voice.deleteClip(voiceDraft.path).catch(() => undefined)
    }
    const voiceMeta: VoiceAudioMeta | null = res.audioPath
      ? {
          path: res.audioPath,
          durationSec: res.durationSec,
          ...(res.mimeType ? { mimeType: res.mimeType } : {}),
        }
      : null
    await send({ text: combined, voiceAudio: voiceMeta })
  }

  function clearVoiceDraft() {
    if (!voiceDraft) return
    const pathToDelete = voiceDraft.path
    setVoiceDraft(null)
    void api.voice.deleteClip(pathToDelete).catch(() => undefined)
  }

  async function confirmPending(accepted: boolean) {
    if (!activeId) return
    setConfirming(true)
    try {
      const result = await api.chat.confirmActions(activeId, accepted)
      await loadConversation(result.conversation.id)
      if (accepted) notifyFromActions(result.assistantMessage)
    } catch (error) {
      pushError(error, 'Não foi possível confirmar.')
    } finally {
      setConfirming(false)
    }
  }

  function notifyFromActions(message: ChatMessage) {
    const names = message.actions.map((item) => item.name)
    if (names.some((name) => name.includes('project') || name.includes('script'))) {
      notifyProjectsChanged()
    }
    if (names.some((name) => name.includes('channel'))) {
      notifyChannelsChanged()
    }
    if (names.some((name) => name.includes('task'))) notifyTasksChanged()
    if (names.some((name) => name.includes('quick_prompt') || name.includes('prompt'))) {
      notifyPromptsChanged()
    }
  }

  async function saveRename(id: string) {
    const title = renameValue.trim()
    if (title) await api.chat.renameConversation(id, title)
    setRenamingId(null)
    await loadList()
  }

  async function removeConversation(id: string) {
    setRemoving(null)
    try {
      await api.chat.removeConversation(id)
    } catch (error) {
      pushError(error, 'Não foi possível excluir a conversa.')
      return
    }
    const list = await loadList()
    if (activeId === id) {
      if (list[0]) await loadConversation(list[0].id)
      else {
        setConversationEpoch((n) => n + 1)
        viewingRef.current = null
        setActiveId(null)
        setMessages([])
      }
    }
  }

  async function toggleContext(next: boolean) {
    setUseProjectContext(next)
    if (activeId) {
      await api.chat.setContext(activeId, {
        useProjectContext: next,
        projectId: contextProject?.id ?? null,
      })
      await loadList()
    }
  }

  async function attachFiles() {
    try {
      const paths = await api.dialog.selectFiles({ projectId: useProjectContext ? contextProject?.id : undefined })
      if (!paths.length) return
      const prepared = await api.chat.prepareAttachments(paths)
      if (prepared.length === 0) {
        push('Não foi possível anexar os arquivos selecionados.', 'error')
        return
      }
      setAttachments((current) => {
        const byPath = new Map(current.map((item) => [item.path, item]))
        for (const item of prepared) byPath.set(item.path, item)
        return [...byPath.values()]
      })
    } catch (error) {
      pushError(error, 'Falha ao anexar arquivo.')
    }
  }

  const grouped = useMemo(() => messages, [messages])
  const compact = variant === 'dock'

  return (
    <div className="flex h-full min-h-0 min-w-0 overflow-hidden">
      <aside
        className={cn(
          'flex shrink-0 flex-col overflow-hidden border-r border-border-soft bg-sidebar',
          compact ? 'w-[min(10.5rem,38%)] min-w-[8.75rem] max-w-[13.75rem]' : 'w-[240px]',
        )}
      >
        <div className="p-3">
          <Button fullWidth className="h-9 text-xs" icon={<MessageSquarePlus className="h-3.5 w-3.5" />} onClick={() => void startNewConversation()}>
            Nova conversa
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-3">
          <p className="px-2 pb-2 text-xs font-semibold text-muted-2">
            Conversas recentes
          </p>
          {conversations.length === 0 ? (
            <p className="px-2 text-xs text-muted">Nenhuma conversa ainda.</p>
          ) : (
            conversations.map((item) => (
              <div
                key={item.id}
                className={cn(
                  'group mb-1 flex items-center gap-1 rounded-xl px-2 py-2 text-sm',
                  item.id === activeId ? 'bg-accent-subtle/55 text-accent' : 'text-muted hover:bg-hover/60 hover:text-text',
                )}
              >
                {renamingId === item.id ? (
                  <input
                    autoFocus
                    value={renameValue}
                    onChange={(e) => setRenameValue(e.target.value)}
                    onBlur={() => void saveRename(item.id)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void saveRename(item.id)
                    }}
                    className="min-w-0 flex-1 rounded-md bg-bg/20 px-1 py-0.5 text-xs text-text outline-none"
                  />
                ) : (
                  <button
                    type="button"
                    className="min-w-0 flex-1 truncate text-left"
                    onClick={() => void loadConversation(item.id)}
                  >
                    {item.title}
                  </button>
                )}
                <button
                  type="button"
                  className="rounded p-1 text-muted opacity-0 hover:text-text focus-visible:opacity-100 group-hover:opacity-100"
                  aria-label="Renomear conversa"
                  onClick={() => {
                    setRenamingId(item.id)
                    setRenameValue(item.title)
                  }}
                >
                  <Pencil className="h-3 w-3" />
                </button>
                <button
                  type="button"
                  className="rounded p-1 text-muted opacity-0 hover:text-danger focus-visible:opacity-100 group-hover:opacity-100"
                  aria-label="Excluir conversa"
                  onClick={() => setRemoving({ id: item.id, title: item.title })}
                >
                  <Trash2 className="h-3 w-3" />
                </button>
              </div>
            ))
          )}
        </div>
      </aside>

      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className={cn('flex items-center justify-between gap-3 border-b border-border-soft bg-topbar/60', compact ? 'px-3 py-2.5' : 'px-6 py-4')}>
          <div>
            {compact ? null : <p className="text-xs text-muted-2">Atlas / Chat</p>}
            <h1 className={cn('font-display tracking-[-0.015em] text-ivory', compact ? 'text-lg' : 'text-[1.75rem] leading-tight')}>Chat</h1>
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            <ChatAgentBar
              agent={agent}
              agents={agentStatus?.agents}
              snapshot={agentSnapshot}
              modelOverride={modelOverride}
              effortOverride={effortOverride}
              loading={agentLoading}
              compact={compact}
              onAgentChange={(next) => void changeAgent(next)}
              onModelChange={(value) => void changeModelOverride(value)}
              onEffortChange={(value) => void changeEffortOverride(value)}
            />
            {selectedStatus ? (
              <div className="flex items-center gap-1.5 text-xs text-muted">
                <span
                  className={cn(
                    'h-1.5 w-1.5 rounded-full',
                    selectedStatus.ready ? 'bg-success' : 'bg-muted-2',
                  )}
                />
                {selectedStatus.ready ? 'Pronto' : 'Desconectado'}
              </div>
            ) : null}
            {selectedStatus && !selectedStatus.ready ? (
              <Button variant="secondary" className="h-8 text-xs" onClick={() => navigate('/configuracoes')}>
                Configurar
              </Button>
            ) : null}
            {onResetSize ? (
              <div ref={sizeMenuRef} className="relative">
                <button
                  type="button"
                  className="rounded-lg p-1.5 text-muted hover:bg-hover hover:text-text"
                  aria-label="Mais opções do chat"
                  aria-expanded={sizeMenuOpen}
                  onClick={() => setSizeMenuOpen((open) => !open)}
                >
                  <MoreVertical className="h-4 w-4" />
                </button>
                {sizeMenuOpen ? (
                  <div className="atlas-pop absolute right-0 top-full z-30 mt-1 min-w-[10.5rem] rounded-xl border border-border bg-elevated py-1 shadow-popover">
                    <button
                      type="button"
                      className="block w-full px-3 py-2 text-left text-xs text-text hover:bg-hover"
                      onClick={() => {
                        setSizeMenuOpen(false)
                        onResetSize()
                      }}
                    >
                      Restaurar tamanho
                    </button>
                  </div>
                ) : null}
              </div>
            ) : null}
            {onClose ? (
              <button
                type="button"
                className="rounded-lg p-1.5 text-muted hover:bg-hover hover:text-text"
                aria-label="Fechar chat"
                onClick={onClose}
              >
                <X className="h-4 w-4" />
              </button>
            ) : null}
          </div>
        </header>

        {contextProject ? (
          <div className={cn('flex items-center gap-3 border-b border-border-soft text-sm', compact ? 'px-3 py-2' : 'px-6 py-2.5')}>
            <span className="text-muted">Contexto:</span>
            <span className="font-medium text-text">
              {contextProject.name}
              {contextProject.description ? ` — ${contextProject.description}` : ''}
            </span>
            <label className="ml-auto flex cursor-pointer items-center gap-2 text-xs text-muted">
              <input
                type="checkbox"
                checked={useProjectContext}
                onChange={(e) => void toggleContext(e.target.checked)}
              />
              Usar contexto do projeto atual
            </label>
          </div>
        ) : null}

        <div ref={listRef} className={cn('min-h-0 flex-1 overflow-y-auto', compact ? 'px-3 py-3' : 'px-6 py-5')}>
          {grouped.length === 0 && !sending ? (
            <div className="flex h-full flex-col items-center justify-center text-center">
              <p className="text-sm text-muted">Peça qualquer coisa ao Atlas.</p>
              <p className="mt-1 max-w-md text-xs text-muted-2">
                Criar canais, projetos, tarefas ou prompts — o Chat usa as mesmas funções da interface.
              </p>
            </div>
          ) : (
            <div className="mx-auto max-w-3xl space-y-5">
              {grouped.map((message, index) => {
                const prev = grouped[index - 1]
                const showAgent =
                  message.role === 'assistant' &&
                  (prev?.role !== 'assistant' || prev.agent !== message.agent)
                return (
                  <div key={message.id} className={cn('flex', message.role === 'user' ? 'justify-end' : 'justify-start')}>
                    <div className={cn('max-w-[85%]', message.role === 'user' ? 'text-right' : 'text-left')}>
                      {showAgent ? (
                        <div className="mb-1 text-xs font-semibold text-muted-2">
                          {agentLabel(message.agent)}
                        </div>
                      ) : null}
                      <div
                        className={cn(
                          'whitespace-pre-wrap rounded-2xl px-4 py-3 text-sm leading-relaxed',
                          message.role === 'user'
                            ? 'bg-accent-subtle/75 text-text'
                            : 'border border-border-soft bg-card text-text',
                        )}
                      >
                        {message.attachments?.some((file) => file.isVoiceNote) ? (
                          <div className="mb-2 flex flex-col gap-1.5 text-left">
                            {message.attachments
                              .filter((file) => file.isVoiceNote)
                              .map((file) => (
                                <VoiceAudioPlayer
                                  key={file.path}
                                  audio={{ path: file.path, durationSec: file.durationSec ?? 0 }}
                                  variant="bubble"
                                />
                              ))}
                          </div>
                        ) : null}
                        {message.content}
                      </div>
                      {message.attachments?.some((file) => !file.isVoiceNote) ? (
                        <div className={cn('mt-1.5 flex flex-wrap gap-1', message.role === 'user' ? 'justify-end' : 'justify-start')}>
                          {message.attachments
                            .filter((file) => !file.isVoiceNote)
                            .map((file) => {
                              const Icon = attachmentIcon(file.kind)
                              return (
                                <span
                                  key={file.path}
                                  className="inline-flex max-w-full items-center gap-1 rounded-lg border border-border bg-elevated px-2 py-1 text-xs text-muted"
                                >
                                  <Icon className="h-3 w-3 shrink-0" />
                                  <span className="truncate">{file.name}</span>
                                </span>
                              )
                            })}
                        </div>
                      ) : null}
                      {message.role === 'assistant' ? (
                        <ChatActionCards
                          results={message.actions}
                          pending={message.pendingConfirmation}
                          confirming={confirming}
                          onConfirm={() => void confirmPending(true)}
                          onCancel={() => void confirmPending(false)}
                        />
                      ) : null}
                      <div className="mt-1 text-xs tabular-nums text-muted-2">{formatTime(message.createdAt)}</div>
                    </div>
                  </div>
                )
              })}

              {sending ? (
                <div className="text-sm text-muted">
                  {progress?.label || `${agentLabel(agent)} está pensando...`}
                </div>
              ) : null}
            </div>
          )}
        </div>

        {actionLogs.length > 0 ? (
          <div className={cn('border-t border-border-soft text-xs text-muted', compact ? 'px-3 py-1.5' : 'px-6 py-2')}>
            {actionLogs.slice(-3).map((item) => (
              <div key={item.createdAt + item.summary}>
                {formatTime(item.createdAt)} · {item.summary}
              </div>
            ))}
          </div>
        ) : null}

        <footer className={cn('border-t border-border-soft', compact ? 'px-3 py-3' : 'px-6 py-4')}>
          {voice.error ? (
            <div className="mb-2">
              <VoiceErrorNotice message={voice.error} onDismiss={voice.clearError} />
            </div>
          ) : null}
          {voiceDraft ? (
            <div className="mb-2">
              <VoiceAudioPlayer
                audio={voiceDraft}
                variant="draft"
                label="Áudio gravado"
                disabled={sending}
                onRemove={clearVoiceDraft}
              />
            </div>
          ) : null}
          {attachments.length > 0 ? (
            <div className="mb-2 flex flex-wrap gap-1.5">
              {attachments.map((file) => {
                const Icon = attachmentIcon(file.kind)
                return (
                  <span
                    key={file.path}
                    className="inline-flex max-w-full items-center gap-1 rounded-lg border border-border bg-elevated px-2 py-1 text-xs text-text"
                  >
                    <Icon className="h-3 w-3 shrink-0" />
                    <span className="truncate">{file.name}</span>
                    <button
                      type="button"
                      className="rounded p-0.5 text-muted hover:text-text"
                      aria-label={`Remover ${file.name}`}
                      onClick={() => setAttachments((current) => current.filter((item) => item.path !== file.path))}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                )
              })}
            </div>
          ) : null}
          {voice.isActive ? (
            <div className="mb-2">
              <VoiceRecordingBar
                status={voice.status}
                elapsedSec={voice.elapsedSec}
                levels={voice.levels}
                compact={compact}
                canSendDirect={!selectedStatus || selectedStatus.ready}
                onCancel={voice.cancelRecording}
                onStopToEdit={() => void handleVoiceStopToEdit()}
                onSendDirect={() => void handleVoiceSendDirect()}
              />
            </div>
          ) : null}
          {conversation.isActive ? (
            <div className="mb-2">
              <VoiceConversationPanel conversation={conversation} />
            </div>
          ) : null}
          <div className="flex items-end gap-2">
            <button
              type="button"
              className="mb-1 rounded-xl p-2 text-muted hover:bg-hover hover:text-text"
              title="Anexar arquivo"
              onClick={() => void attachFiles()}
              disabled={sending || voice.isActive}
            >
              <Paperclip className="h-4 w-4" />
            </button>
            <textarea
              ref={textareaRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault()
                  void send()
                }
              }}
              rows={compact ? 2 : 3}
              placeholder="Escreva ou grave um áudio para o Atlas..."
              className="min-h-[64px] flex-1 resize-none rounded-2xl border border-border bg-input px-4 py-3 text-sm text-text outline-none placeholder:text-muted-2 focus:border-accent/55"
              disabled={sending}
            />
            {!voice.isActive && !conversation.isActive ? (
              <div className="mb-1 flex gap-1.5">
                <VoiceRecordButton
                  size={compact ? 'icon' : 'lg'}
                  disabled={sending}
                  onClick={() => void voice.startRecording()}
                />
                <VoiceConversationButton
                  conversation={conversation}
                  disabled={sending || Boolean(selectedStatus && !selectedStatus.ready)}
                />
              </div>
            ) : null}
            <Button
              className="mb-1 h-11 px-4"
              icon={<SendHorizontal className="h-4 w-4" />}
              disabled={sending || voice.isActive || (!draft.trim() && attachments.length === 0 && !voiceDraft)}
              onClick={() => void send()}
            >
              Enviar
            </Button>
          </div>
          {lastAssistant?.pendingConfirmation ? null : (
            <p className="mx-auto mt-2 max-w-3xl text-xs text-muted-2">
              Enter envia · Shift + Enter nova linha · Microfone grava áudio · Ondas abrem a conversa por voz · Agente ativo: {agentLabel(agent)}
            </p>
          )}
        </footer>
      </section>
      <ConfirmDialog
        open={Boolean(removing)}
        title="Excluir conversa?"
        message={`"${removing?.title ?? ''}" será apagada e não poderá ser recuperada.`}
        confirmLabel="Excluir"
        tone="danger"
        onConfirm={() => { if (removing) void removeConversation(removing.id) }}
        onClose={() => setRemoving(null)}
      />
    </div>
  )
}
