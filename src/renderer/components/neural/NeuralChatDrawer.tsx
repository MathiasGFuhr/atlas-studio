import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { BookmarkPlus, BrainCircuit, Check, CheckCheck, ImagePlus, Send, Sparkles, Trash2, X } from 'lucide-react'
import {
  NEURAL_CHAT_CATEGORIES,
  type NeuralChatMemoryProposal,
  type NeuralChatMessage,
  type NeuralChatMode,
  type NeuralChatProvider,
  type NeuralChatSnapshot,
  type NeuralMemoryScope,
} from '../../../shared/neural/contracts'
import { getAtlasApi } from '../../lib/api'

function scopeKey(scope: NeuralMemoryScope, id: string | null): string {
  return `${scope}:${id ?? ''}`
}

function parseScopeKey(key: string): { scope: NeuralMemoryScope; targetId: string | null } {
  const idx = key.indexOf(':')
  if (idx < 0) return { scope: 'user', targetId: null }
  return { scope: key.slice(0, idx) as NeuralMemoryScope, targetId: key.slice(idx + 1) || null }
}

function formatTime(iso: string): string {
  const date = new Date(iso)
  if (!Number.isFinite(date.getTime())) return ''
  return date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
}

function defaultTitleFromText(text: string): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  const first = clean.split(/[\n.!?]/)[0]?.trim() || clean
  return first.length <= 68 ? first : `${first.slice(0, 67).trim()}…`
}

const MAX_ATTACHED_IMAGES = 10

interface AttachedExampleImage {
  path: string
  name: string
  dataUrl: string | null
}

function basenameOf(filePath: string): string {
  const parts = filePath.split(/[\\/]/)
  return parts[parts.length - 1] || filePath
}

const STARTERS = [
  { label: 'Estudar fotos de show (plateia, banda, luzes)', text: '', pickImages: true },
  { label: 'O que já temos na memória?', text: 'O que já temos salvo na memória?', pickImages: false },
  { label: 'Desenvolver ideia de clipe', text: 'Quero organizar uma ideia visual nova para um clipe musical.', pickImages: false },
  { label: 'Regra de edição rápida', text: 'Preferir cortes secos e precisos no refrão, sem flash branco.', pickImages: false },
] as const

interface ProposalDraft {
  title: string
  category: string
  text: string
}

export function NeuralChatDrawer({
  accountId,
  onClose,
  onMemoryChanged,
}: {
  accountId: string
  onClose: () => void
  onMemoryChanged: () => void
}) {
  const api = getAtlasApi()
  const [snapshot, setSnapshot] = useState<NeuralChatSnapshot | null>(null)
  const [mode, setMode] = useState<NeuralChatMode>('ai')
  const [provider, setProvider] = useState<NeuralChatProvider>('codex')
  const [target, setTarget] = useState('user:')
  const [category, setCategory] = useState<string>('auto')
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [savingKey, setSavingKey] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [drafts, setDrafts] = useState<Record<string, ProposalDraft>>({})
  const [dismissedProposals, setDismissedProposals] = useState<Record<string, true>>({})
  const [attachedImages, setAttachedImages] = useState<AttachedExampleImage[]>([])
  const [savingAllMsgId, setSavingAllMsgId] = useState<string | null>(null)

  const closeBtnRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const listEndRef = useRef<HTMLDivElement>(null)
  const alive = useRef(true)
  const providerInitialized = useRef(false)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const applySnapshot = useCallback((next: NeuralChatSnapshot) => {
    setSnapshot(next)
    if (!providerInitialized.current) {
      providerInitialized.current = true
      const readyProvider = next.providers.find((item) => item.ready)
      if (readyProvider) {
        setProvider(readyProvider.id)
      } else {
        setMode('local')
      }
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setError('')
    void api.neural
      .getChat({ expectedAccountId: accountId })
      .then((next) => {
        if (!cancelled) applySnapshot(next)
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Não foi possível carregar o chat neural.')
      })
      .finally(() => {
        if (!cancelled) setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [accountId, api, applySnapshot])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    inputRef.current?.focus()
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  useEffect(() => {
    listEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' })
  }, [snapshot?.messages.length, sending])

  const selectedProvider = useMemo(
    () => snapshot?.providers.find((item) => item.id === provider) ?? null,
    [snapshot?.providers, provider],
  )
  const hasReadyProvider = useMemo(
    () => Boolean(snapshot?.providers.some((item) => item.ready)),
    [snapshot?.providers],
  )

  async function pickExampleImages() {
    if (sending || loading || attachedImages.length >= MAX_ATTACHED_IMAGES) return
    setError('')
    try {
      const picked = await api.dialog.selectImages({
        title: 'Selecionar imagens de exemplo para o Atlas Neural (até 10)',
      })
      if (!picked || picked.length === 0 || !alive.current) return
      const existing = new Set(attachedImages.map((img) => img.path.toLowerCase()))
      const remaining = MAX_ATTACHED_IMAGES - attachedImages.length
      const nextPaths = picked
        .filter((p) => p && !existing.has(p.toLowerCase()))
        .slice(0, remaining)
      if (nextPaths.length === 0) return
      const loaded = await Promise.all(
        nextPaths.map(async (filePath) => ({
          path: filePath,
          name: basenameOf(filePath),
          dataUrl: await api.dialog.readImageDataUrl(filePath).catch(() => null),
        })),
      )
      if (!alive.current) return
      setAttachedImages((prev) => [...prev, ...loaded].slice(0, MAX_ATTACHED_IMAGES))
      setMode('ai')
      inputRef.current?.focus()
    } catch (err) {
      if (alive.current) {
        setError(err instanceof Error ? err.message : 'Não foi possível selecionar imagens de exemplo.')
      }
    }
  }

  async function saveAllProposals(message: NeuralChatMessage) {
    if (savingKey || savingAllMsgId || sending || !message.proposals?.length) return
    const pending = message.proposals.filter(
      (p) => !p.savedMemoryId && !dismissedProposals[p.id],
    )
    if (pending.length === 0) return
    setSavingAllMsgId(message.id)
    setError('')
    try {
      let latestChat = snapshot
      for (const proposal of pending) {
        const draft = drafts[proposal.id] ?? {
          title: proposal.title,
          category: proposal.category,
          text: proposal.text,
        }
        if (!draft.title.trim() || !draft.text.trim()) continue
        const result = await api.neural.saveChatMemory({
          expectedAccountId: accountId,
          messageId: message.id,
          proposalId: proposal.id,
          scope: proposal.scope,
          targetId: proposal.targetId,
          title: draft.title.trim(),
          category: draft.category.trim() || 'Ideias',
          text: draft.text.trim(),
          confirmImmediately: true,
        })
        latestChat = result.chat
      }
      if (!alive.current) return
      if (latestChat) setSnapshot(latestChat)
      onMemoryChanged()
    } catch (err) {
      if (alive.current) {
        setError(err instanceof Error ? err.message : 'Não foi possível salvar todas as ideias na memória.')
      }
    } finally {
      if (alive.current) setSavingAllMsgId(null)
    }
  }

  async function submit(action: 'chat' | 'save_memory', overrideText?: string) {
    const text = (overrideText ?? input).trim()
    const hasImages = action === 'chat' && attachedImages.length > 0
    if ((!text && !hasImages) || sending || loading) return
    if (action === 'chat' && (mode === 'ai' || hasImages) && !selectedProvider?.ready) {
      setError(`${selectedProvider?.label ?? 'A IA'} não está conectada. Troque de provedor ou mude para Sem IA.`)
      return
    }
    setSending(true)
    setError('')
    try {
      const parsedTarget = parseScopeKey(target)
      const effectiveMode = action === 'save_memory' ? 'local' : hasImages ? 'ai' : mode
      const result = await api.neural.sendChat({
        expectedAccountId: accountId,
        mode: effectiveMode,
        ...(effectiveMode === 'ai' ? { provider } : {}),
        scope: parsedTarget.scope,
        targetId: parsedTarget.targetId,
        text,
        action,
        ...(category !== 'auto' ? { category } : {}),
        ...(action === 'save_memory' ? { confirmImmediately: true } : {}),
        ...(hasImages ? { imagePaths: attachedImages.map((img) => img.path) } : {}),
      })
      if (!alive.current) return
      setSnapshot(result.chat)
      if (overrideText === undefined) setInput('')
      if (hasImages) setAttachedImages([])
      if (result.memoryChanged) onMemoryChanged()
    } catch (err) {
      if (alive.current) {
        setError(err instanceof Error ? err.message : 'Não foi possível concluir a mensagem.')
      }
    } finally {
      if (alive.current) setSending(false)
    }
  }

  async function saveProposal(message: NeuralChatMessage, proposal: NeuralChatMemoryProposal, confirmImmediately: boolean) {
    if (savingKey || sending) return
    const key = `${message.id}:${proposal.id}`
    const draft = drafts[proposal.id] ?? {
      title: proposal.title,
      category: proposal.category,
      text: proposal.text,
    }
    if (!draft.title.trim() || !draft.text.trim()) return
    setSavingKey(key)
    setError('')
    try {
      const result = await api.neural.saveChatMemory({
        expectedAccountId: accountId,
        messageId: message.id,
        proposalId: proposal.id,
        scope: proposal.scope,
        targetId: proposal.targetId,
        title: draft.title.trim(),
        category: draft.category.trim() || 'Preferências',
        text: draft.text.trim(),
        confirmImmediately,
      })
      if (!alive.current) return
      setSnapshot(result.chat)
      onMemoryChanged()
    } catch (err) {
      if (alive.current) {
        setError(err instanceof Error ? err.message : 'Não foi possível salvar esta memória.')
      }
    } finally {
      if (alive.current) setSavingKey(null)
    }
  }

  async function saveMessageDirectly(message: NeuralChatMessage) {
    if (savingKey || sending) return
    const key = `msg:${message.id}`
    setSavingKey(key)
    setError('')
    try {
      const result = await api.neural.saveChatMemory({
        expectedAccountId: accountId,
        messageId: message.id,
        scope: message.scope,
        targetId: message.targetId,
        title: defaultTitleFromText(message.text),
        category: category !== 'auto' ? category : 'Ideias',
        text: message.text.slice(0, 4000),
        confirmImmediately: true,
      })
      if (!alive.current) return
      setSnapshot(result.chat)
      onMemoryChanged()
    } catch (err) {
      if (alive.current) {
        setError(err instanceof Error ? err.message : 'Não foi possível salvar a mensagem na memória.')
      }
    } finally {
      if (alive.current) setSavingKey(null)
    }
  }

  async function clearHistory() {
    if (sending || loading || !snapshot?.messages.length) return
    setError('')
    try {
      const next = await api.neural.clearChat({ expectedAccountId: accountId })
      if (alive.current) {
        setSnapshot(next)
        setDrafts({})
        setDismissedProposals({})
      }
    } catch (err) {
      if (alive.current) setError(err instanceof Error ? err.message : 'Não foi possível limpar a conversa.')
    }
  }

  function updateDraft(proposal: NeuralChatMemoryProposal, patch: Partial<ProposalDraft>) {
    setDrafts((prev) => {
      const current = prev[proposal.id] ?? {
        title: proposal.title,
        category: proposal.category,
        text: proposal.text,
      }
      return { ...prev, [proposal.id]: { ...current, ...patch } }
    })
  }

  return (
    <aside className="neural-chat-drawer" role="dialog" aria-label="Chat do Atlas Neural">
      <div className="neural-chat-head">
        <div className="neural-chat-head-title">
          <div className="neural-chat-badge-icon" aria-hidden="true">
            <BrainCircuit size={17} />
          </div>
          <div>
            <h2>Chat Neural</h2>
            <p>
              {mode === 'ai'
                ? selectedProvider?.ready
                  ? `Com IA · ${selectedProvider.label}`
                  : 'Com IA · nenhum provedor pronto'
                : 'Sem IA · 100% local · 0 tokens'}
            </p>
          </div>
        </div>
        <div className="neural-chat-head-actions">
          <button
            type="button"
            className="neural-icon-button"
            aria-label="Limpar conversa"
            title="Limpar conversa (não apaga memórias salvas)"
            disabled={sending || !snapshot?.messages.length}
            onClick={() => void clearHistory()}
          >
            <Trash2 size={16} />
          </button>
          <button
            ref={closeBtnRef}
            type="button"
            className="neural-icon-button"
            aria-label="Fechar chat neural"
            onClick={onClose}
          >
            <X size={18} />
          </button>
        </div>
      </div>

      <div className="neural-chat-controls">
        <div className="neural-chat-mode-switch" role="group" aria-label="Modo do chat neural">
          <button
            type="button"
            aria-pressed={mode === 'ai'}
            className={mode === 'ai' ? 'is-active' : ''}
            onClick={() => {
              setMode('ai')
              setError('')
            }}
          >
            <Sparkles size={13} aria-hidden="true" />
            <span>Com IA</span>
          </button>
          <button
            type="button"
            aria-pressed={mode === 'local'}
            className={mode === 'local' ? 'is-active' : ''}
            onClick={() => {
              setMode('local')
              setError('')
            }}
          >
            <BrainCircuit size={13} aria-hidden="true" />
            <span>Sem IA (Local)</span>
          </button>
        </div>

        {mode === 'ai' && snapshot && (
          <div className="neural-chat-providers" role="group" aria-label="Provedor de IA">
            {snapshot.providers.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-pressed={provider === item.id}
                className={`neural-provider-chip${provider === item.id ? ' is-selected' : ''}${item.ready ? ' is-ready' : ''}`}
                title={item.message}
                onClick={() => {
                  setProvider(item.id)
                  setError('')
                }}
              >
                <span className="neural-provider-dot" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        )}

        {mode === 'ai' && snapshot && !hasReadyProvider && (
          <div className="neural-chat-notice" role="status">
            <span>Nenhum provedor de IA está conectado agora.</span>
            <button type="button" onClick={() => setMode('local')}>
              Usar Sem IA
            </button>
          </div>
        )}

        <div className="neural-chat-scope-row">
          <label className="neural-chat-field">
            <span>Destino no cérebro</span>
            <select
              value={target}
              disabled={sending || loading}
              onChange={(e) => setTarget(e.target.value)}
            >
              {(snapshot?.targets ?? [{ scope: 'user', id: null, label: 'Minha memória', channelId: null }]).map((item) => (
                <option key={scopeKey(item.scope, item.id)} value={scopeKey(item.scope, item.id)}>
                  {item.scope === 'artist' ? 'Cantor · ' : item.scope === 'project' ? 'Projeto · ' : ''}
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <label className="neural-chat-field neural-chat-field-cat">
            <span>Categoria</span>
            <select
              value={category}
              disabled={sending}
              onChange={(e) => setCategory(e.target.value)}
            >
              <option value="auto">Automática</option>
              {NEURAL_CHAT_CATEGORIES.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      <div className="neural-chat-messages">
        {loading && <p className="neural-chat-empty-note" role="status">Carregando chat neural…</p>}
        {!loading && (!snapshot || snapshot.messages.length === 0) && (
          <div className="neural-chat-empty">
            <p className="neural-chat-empty-lead">
              Converse com a IA sobre ideias e estilo, pergunte o que o cérebro já lembra ou mande anotações direto para a memória — com ou sem IA.
            </p>
            <div className="neural-chat-starters">
              {STARTERS.map((starter) => (
                <button
                  key={starter.label}
                  type="button"
                  className="neural-starter-chip"
                  onClick={() => {
                    if (starter.pickImages) {
                      void pickExampleImages()
                      return
                    }
                    setInput(starter.text)
                    inputRef.current?.focus()
                  }}
                >
                  {starter.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {snapshot?.messages.map((message) => (
          <article
            key={message.id}
            className={`neural-msg ${message.role === 'user' ? 'neural-msg-user' : 'neural-msg-assistant'}`}
          >
            <div className="neural-msg-meta">
              <span>
                {message.role === 'user'
                  ? `Você · ${message.scopeLabel}`
                  : message.mode === 'ai'
                    ? `${message.provider === 'claude' ? 'Claude' : message.provider === 'antigravity' ? 'Antigravity' : 'Codex'} · IA`
                    : 'Atlas Neural · Local'}
              </span>
              <span>{formatTime(message.createdAt)}</span>
            </div>

            {message.attachedImageCount && message.attachedImageCount > 0 ? (
              <div
                className="neural-msg-images-badge"
                title={message.attachedImageNames?.join(', ') || undefined}
              >
                <ImagePlus size={12} aria-hidden="true" />
                <span>
                  {message.attachedImageCount}{' '}
                  {message.attachedImageCount === 1
                    ? 'imagem de exemplo estudada'
                    : 'imagens de exemplo estudadas'}
                </span>
              </div>
            ) : null}

            <p className="neural-msg-body">{message.text}</p>

            {message.role === 'assistant' && (message.usedMemories !== undefined || message.tokenUsage?.totalTokens) && (
              <p className="neural-msg-foot">
                {message.usedMemories !== undefined && `${message.usedMemories} memória(s) consultada(s)`}
                {message.usedMemories !== undefined && message.tokenUsage?.totalTokens ? ' · ' : ''}
                {message.tokenUsage?.totalTokens
                  ? `${message.tokenUsage.totalTokens.toLocaleString('pt-BR')} tokens`
                  : null}
              </p>
            )}

            {message.savedMemory && (
              <div className="neural-saved-pill" role="status">
                <Check size={13} aria-hidden="true" />
                <span>
                  Salva no cérebro · {message.savedMemory.category} ({message.savedMemory.status === 'confirmed' ? 'Confirmada' : 'Candidata'})
                </span>
              </div>
            )}

            {(() => {
              const unsavedCount = (message.proposals ?? []).filter(
                (p) => !p.savedMemoryId && !dismissedProposals[p.id],
              ).length
              if (unsavedCount < 2) return null
              return (
                <div className="neural-proposal-batch-bar">
                  <span>{unsavedCount} ideias prontas para o cérebro</span>
                  <button
                    type="button"
                    className="neural-btn-confirm"
                    disabled={savingKey !== null || savingAllMsgId !== null || sending}
                    onClick={() => void saveAllProposals(message)}
                  >
                    <CheckCheck size={13} aria-hidden="true" />
                    <span>
                      {savingAllMsgId === message.id
                        ? 'Salvando todas…'
                        : `Salvar todas (${unsavedCount})`}
                    </span>
                  </button>
                </div>
              )
            })()}

            {message.proposals?.map((proposal) => {
              if (dismissedProposals[proposal.id] && !proposal.savedMemoryId) return null
              const draft = drafts[proposal.id] ?? {
                title: proposal.title,
                category: proposal.category,
                text: proposal.text,
              }
              const key = `${message.id}:${proposal.id}`
              return (
                <div key={proposal.id} className="neural-proposal-card">
                  <div className="neural-proposal-head">
                    <span className="neural-proposal-badge">Sugestão para memória</span>
                    {!proposal.savedMemoryId && (
                      <button
                        type="button"
                        className="neural-proposal-dismiss"
                        onClick={() => setDismissedProposals((prev) => ({ ...prev, [proposal.id]: true }))}
                      >
                        Ignorar
                      </button>
                    )}
                  </div>
                  {proposal.savedMemoryId ? (
                    <>
                      <p className="neural-proposal-saved-title">{proposal.title}</p>
                      <p className="neural-proposal-saved-text">{proposal.text}</p>
                      <div className="neural-saved-pill">
                        <Check size={13} aria-hidden="true" />
                        <span>
                          Salva no cérebro ({proposal.savedStatus === 'confirmed' ? 'Ativa / Confirmada' : 'Candidata'})
                        </span>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="neural-proposal-inputs">
                        <input
                          type="text"
                          aria-label="Título da memória"
                          maxLength={180}
                          value={draft.title}
                          onChange={(e) => updateDraft(proposal, { title: e.target.value })}
                        />
                        <select
                          aria-label="Categoria da memória"
                          value={draft.category}
                          onChange={(e) => updateDraft(proposal, { category: e.target.value })}
                        >
                          {!NEURAL_CHAT_CATEGORIES.includes(draft.category as (typeof NEURAL_CHAT_CATEGORIES)[number]) && (
                            <option value={draft.category}>{draft.category}</option>
                          )}
                          {NEURAL_CHAT_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                      </div>
                      <textarea
                        aria-label="Texto da memória"
                        rows={2}
                        maxLength={4000}
                        value={draft.text}
                        onChange={(e) => updateDraft(proposal, { text: e.target.value })}
                      />
                      <div className="neural-proposal-actions">
                        <button
                          type="button"
                          className="neural-btn-confirm"
                          disabled={savingKey !== null || !draft.title.trim() || !draft.text.trim()}
                          onClick={() => void saveProposal(message, proposal, true)}
                        >
                          <BrainCircuit size={13} aria-hidden="true" />
                          <span>{savingKey === key ? 'Salvando…' : 'Salvar no cérebro'}</span>
                        </button>
                        <button
                          type="button"
                          className="neural-btn-candidate"
                          disabled={savingKey !== null || !draft.title.trim() || !draft.text.trim()}
                          onClick={() => void saveProposal(message, proposal, false)}
                        >
                          Como candidata
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )
            })}

            {!message.savedMemory && (!message.proposals || message.proposals.length === 0) && (
              <div className="neural-msg-quick">
                <button
                  type="button"
                  disabled={savingKey !== null || sending}
                  onClick={() => void saveMessageDirectly(message)}
                >
                  <BookmarkPlus size={12} aria-hidden="true" />
                  <span>{savingKey === `msg:${message.id}` ? 'Salvando…' : 'Enviar para memória'}</span>
                </button>
              </div>
            )}
          </article>
        ))}

        {sending && (
          <div className="neural-msg neural-msg-assistant neural-msg-thinking" role="status">
            {attachedImages.length > 0
              ? `${selectedProvider?.label ?? 'IA'} estudando ${attachedImages.length} imagem(ns) de exemplo…`
              : mode === 'ai'
                ? `${selectedProvider?.label ?? 'IA'} pensando…`
                : 'Processando localmente…'}
          </div>
        )}
        <div ref={listEndRef} />
      </div>

      {error && (
        <p role="alert" className="neural-chat-error">
          {error}
        </p>
      )}

      <form
        className="neural-chat-composer"
        onSubmit={(event) => {
          event.preventDefault()
          void submit('chat')
        }}
      >
        {attachedImages.length > 0 && (
          <div className="neural-attached-strip" aria-label="Imagens de exemplo anexadas">
            <div className="neural-attached-strip-head">
              <span>
                {attachedImages.length}/{MAX_ATTACHED_IMAGES} imagens de exemplo · Visão IA
              </span>
              <button
                type="button"
                className="neural-proposal-dismiss"
                disabled={sending}
                onClick={() => setAttachedImages([])}
              >
                Limpar
              </button>
            </div>
            <div className="neural-attached-thumbs">
              {attachedImages.map((img) => (
                <div key={img.path} className="neural-attached-thumb" title={img.name}>
                  {img.dataUrl ? (
                    <img src={img.dataUrl} alt={img.name} />
                  ) : (
                    <span className="neural-attached-fallback">{img.name.slice(0, 12)}</span>
                  )}
                  <button
                    type="button"
                    aria-label={`Remover ${img.name}`}
                    disabled={sending}
                    onClick={() =>
                      setAttachedImages((prev) => prev.filter((item) => item.path !== img.path))
                    }
                  >
                    <X size={11} aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
        <textarea
          ref={inputRef}
          rows={2}
          maxLength={4000}
          value={input}
          disabled={sending || loading}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault()
              void submit('chat')
            }
          }}
          placeholder={
            attachedImages.length > 0
              ? 'Opcional: diga o foco (ex.: plateia, baterista, guitarrista, show de luzes) ou clique em Estudar fotos…'
              : mode === 'ai'
                ? 'Converse com a IA, anexe fotos de exemplo ou mande direto para a memória…'
                : 'Consulte o que o cérebro sabe ou escreva uma ideia para guardar (0 tokens)…'
          }
        />
        <div className="neural-chat-composer-bar">
          <div className="neural-chat-composer-left">
            <button
              type="button"
              className="neural-btn-attach"
              disabled={sending || loading || attachedImages.length >= MAX_ATTACHED_IMAGES}
              title="Anexar até 10 prints/fotos de exemplo para a IA estudar com visão e extrair ideias"
              onClick={() => void pickExampleImages()}
            >
              <ImagePlus size={14} aria-hidden="true" />
              <span>{attachedImages.length > 0 ? `Fotos (${attachedImages.length})` : 'Estudar fotos'}</span>
            </button>
            <button
              type="button"
              className="neural-btn-memory"
              disabled={sending || loading || !input.trim() || attachedImages.length > 0}
              title="Salva direto na memória deste escopo sem gastar tokens de IA"
              onClick={() => void submit('save_memory')}
            >
              <BrainCircuit size={14} aria-hidden="true" />
              <span>Mandar para memória</span>
            </button>
          </div>
          <button
            type="submit"
            className="neural-btn-send"
            disabled={
              sending ||
              loading ||
              (!input.trim() && attachedImages.length === 0) ||
              ((mode === 'ai' || attachedImages.length > 0) && !selectedProvider?.ready)
            }
          >
            <Send size={14} aria-hidden="true" />
            <span>
              {attachedImages.length > 0
                ? 'Estudar fotos'
                : mode === 'ai'
                  ? 'Conversar'
                  : 'Enviar local'}
            </span>
          </button>
        </div>
      </form>
    </aside>
  )
}
