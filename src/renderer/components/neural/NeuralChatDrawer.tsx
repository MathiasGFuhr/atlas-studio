import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { BookmarkPlus, BrainCircuit, Check, CheckCheck, Clapperboard, ImagePlus, Send, Sparkles, Trash2, X } from 'lucide-react'
import {
  NEURAL_CHAT_CATEGORIES,
  type NeuralChatEditorActionSuggestion,
  type NeuralChatProductionSuggestion,
  type NeuralChatMemoryProposal,
  type NeuralChatMessage,
  type NeuralChatMode,
  type NeuralChatProvider,
  type NeuralChatSnapshot,
  type NeuralMemoryScope,
  type NeuralLockActionView,
} from '../../../shared/neural/contracts'
import { getAtlasApi } from '../../lib/api'
import { neuralActionSpec, parseNeuralProductionAction, type NeuralProductionPlanView } from '../../../shared/neural/productionActions'
import { NeuralActionFields } from './NeuralActionFields'
import { hasVerifiedActionReceipt } from './neuralActionView'
import { describeNeuralEditorAction, parseNeuralEditorAction } from '../../../shared/neural/editorActions'
import { composeVoiceAndText, type VoiceAudioMeta } from '../../../shared/voice/voiceInput'
import { useVoiceConversation } from '../../hooks/useVoiceConversation'
import { useVoiceRecorder } from '../../hooks/useVoiceRecorder'
import { VoiceConversationButton, VoiceConversationPanel } from '../voice/VoiceConversation'
import { VoiceAudioPlayer } from '../voice/VoiceAudioPlayer'
import { VoiceErrorNotice, VoiceRecordButton, VoiceRecordingBar } from '../voice/VoiceComposerControls'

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
  contextEnabled = false,
  onClose,
  onMemoryChanged,
}: {
  accountId: string
  contextEnabled?: boolean
  onClose: () => void
  onMemoryChanged: () => void
}) {
  const api = getAtlasApi()
  const [snapshot, setSnapshot] = useState<NeuralChatSnapshot | null>(null)
  const [mode, setMode] = useState<NeuralChatMode>('ai')
  const [provider, setProvider] = useState<NeuralChatProvider>('codex')
  const [target, setTarget] = useState('user:')
  const [contextConsentKey, setContextConsentKey] = useState<string | null>(null)
  const currentContextKey = JSON.stringify([accountId, target, provider, mode, contextEnabled])
  const [productionConsent, setProductionConsent] = useState<{ key: string; kind: 'read' | 'suggest' } | null>(null)
  /** Ajustes do dono sobre uma proposta, por ID; a IA nunca preenche campos financeiros ou de consentimento. */
  const [productionEdits, setProductionEdits] = useState<Record<string, Record<string, unknown>>>({})
  const [reviewedProduction, setReviewedProduction] = useState<{ suggestionId: string; key: string; plan: NeuralProductionPlanView } | null>(null)
  const [actionConsentKey, setActionConsentKey] = useState<string | null>(null)
  const [reviewedAction, setReviewedAction] = useState<{ suggestionId: string; key: string; plan: NeuralLockActionView } | null>(null)
  const [actionNotice, setActionNotice] = useState('')
  const [actionBusy, setActionBusy] = useState(false)
  const actionBusyRef = useRef(false)
  const liveContextKey = useRef(currentContextKey)
  liveContextKey.current = currentContextKey
  useEffect(() => {
    setContextConsentKey(null)
    setActionConsentKey(null)
    setProductionConsent(null)
    setReviewedProduction(null)
    setReviewedAction(null)
    setActionNotice('')
    setSnapshot(prev => prev ? { ...prev, messages: prev.messages.map(({ editorActionSuggestions: _surplus, productionActionSuggestions: _surplusProduction, ...message }) => message) } : prev)
  }, [accountId, target, provider, mode, contextEnabled])
  const [category, setCategory] = useState<string>('auto')
  const [input, setInput] = useState('')
  const [webResearch, setWebResearch] = useState(true)
  const navigate = useNavigate()
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [savingKey, setSavingKey] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [drafts, setDrafts] = useState<Record<string, ProposalDraft>>({})
  const [dismissedProposals, setDismissedProposals] = useState<Record<string, true>>({})
  const [attachedImages, setAttachedImages] = useState<AttachedExampleImage[]>([])
  const [savingAllMsgId, setSavingAllMsgId] = useState<string | null>(null)
  const [voiceDraft, setVoiceDraft] = useState<VoiceAudioMeta | null>(null)
  const voice = useVoiceRecorder()
  const voiceActiveRef = useRef(false)
  voiceActiveRef.current = voice.isActive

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
      if (event.key === 'Escape' && !voiceActiveRef.current) onClose()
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
      setContextConsentKey(null)
      setActionConsentKey(null)
      setProductionConsent(null)
      setReviewedProduction(null)
      setReviewedAction(null)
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

  /** Leva o texto como rascunho para a IA do Editor. Nada é enviado sem o usuário confirmar lá. */
  async function openInEditorAi() {
    const text = input.trim(), projectId = parseScopeKey(target).targetId
    if (!text || !projectId || sending) return
    setError('')
    try {
      const editor = (await api.editor.list()).filter((p) => p.musicProjectId === projectId)
        .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]
      if (!editor) { setError('Este projeto ainda não tem uma edição. Crie uma no Editor e tente de novo.'); return }
      const key = `atlas-director-prompt:${editor.id}`
      const draft = window.sessionStorage.getItem(key)?.trim()
      window.sessionStorage.setItem(key, draft && draft !== text ? `${draft}\n\n${text}` : text)
      navigate(`/editor/${editor.id}?tool=ai`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível abrir o Editor.')
    }
  }

  async function submit(
    action: 'chat' | 'save_memory',
    overrideText?: string,
    overrideVoiceAudio?: VoiceAudioMeta | null,
    /** Conversa por voz: o rascunho digitado fica intacto e a falha aparece no painel de voz. */
    spoken = false,
  ) {
    const text = (overrideText ?? input).trim()
    const effectiveVoice = overrideVoiceAudio !== undefined ? overrideVoiceAudio : voiceDraft
    const hasImages = action === 'chat' && attachedImages.length > 0
    if (spoken && (sending || loading || actionBusyRef.current)) {
      throw new Error('Aguarde a operação atual terminar e tente de novo.')
    }
    if ((!text && !hasImages) || sending || loading || actionBusyRef.current) return
    if (action === 'chat' && (mode === 'ai' || hasImages) && !selectedProvider?.ready) {
      const message = `${selectedProvider?.label ?? 'A IA'} não está conectada. Troque de provedor ou mude para Sem IA.`
      if (spoken) throw new Error(message)
      setError(message)
      return
    }
    setSending(true)
    setError('')
    try {
      const parsedTarget = parseScopeKey(target)
      const effectiveMode = action === 'save_memory' ? 'local' : hasImages ? 'ai' : mode
      const productionTurn = contextEnabled && action==='chat' && !hasImages && effectiveMode==='ai' &&
        parsedTarget.scope==='project' && productionConsent?.key===currentContextKey ? productionConsent.kind : null
      const suggestEditorActions = !productionTurn && contextEnabled && action === 'chat' && !hasImages && effectiveMode === 'ai'
        && parsedTarget.scope === 'project' && actionConsentKey === currentContextKey
      const readProjectContext = !productionTurn && !suggestEditorActions && contextEnabled && action === 'chat' && !hasImages && effectiveMode === 'ai'
        && parsedTarget.scope === 'project' && contextConsentKey === currentContextKey
      setContextConsentKey(null)
      setActionConsentKey(null)
      setProductionConsent(null)
      setReviewedProduction(null)
      setReviewedAction(null)
      setActionNotice('')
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
        ...(effectiveVoice ? { voiceAudio: effectiveVoice } : {}),
        ...(readProjectContext ? { readProjectContext: true } : {}),
        ...(suggestEditorActions ? { suggestEditorActions: true } : {}),
        ...(effectiveMode === 'ai' && !hasImages && !readProjectContext && !suggestEditorActions && !productionTurn && webResearch ? { webResearch: true } : {}),
        ...(productionTurn==='read'?{readProductionStatus:true}:productionTurn==='suggest'?{suggestProductionActions:true}:{}),
      })
      if (!alive.current || ((suggestEditorActions || productionTurn) && liveContextKey.current !== currentContextKey)) return
      setSnapshot(result.chat)
      if (overrideText === undefined) setInput('')
      if (!spoken) setVoiceDraft(null)
      if (hasImages) setAttachedImages([])
      if (result.memoryChanged) onMemoryChanged()
      return result.chat.messages.filter((item) => item.role === 'assistant').at(-1)
    } catch (err) {
      if (spoken) throw err
      if (alive.current) {
        // O áudio enviado direto já saiu do campo: devolve o texto para não perder a fala.
        if (overrideText !== undefined) {
          setInput((current) => current || text)
          setVoiceDraft((current) => current ?? effectiveVoice)
        }
        setError(err instanceof Error ? err.message : 'Não foi possível concluir a mensagem.')
      }
    } finally {
      if (alive.current) setSending(false)
    }
  }

  const conversation = useVoiceConversation({
    scopeKey: accountId,
    send: async (text, audio) => {
      const reply = await submit('chat', text, audio, true)
      return {
        text: reply?.text ?? '',
        needsClick: Boolean(reply?.editorActionSuggestions?.length || reply?.productionActionSuggestions?.length),
      }
    },
  })

  async function handleVoiceStopToEdit() {
    const res = await voice.stopAndTranscribe()
    if (!res || !alive.current) return
    setInput((prev) => composeVoiceAndText(prev, res.text))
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
    inputRef.current?.focus()
  }

  async function handleVoiceSendDirect() {
    const res = await voice.stopAndTranscribe()
    if (!res || !alive.current) return
    const combined = composeVoiceAndText(input, res.text)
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
    setInput('')
    await submit('chat', combined, voiceMeta)
  }

  function clearVoiceDraft() {
    if (!voiceDraft) return
    const p = voiceDraft.path
    setVoiceDraft(null)
    void api.voice.deleteClip(p).catch(() => undefined)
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
    if (savingKey || sending || message.editorActionTurn) return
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
    if (sending || loading || actionBusyRef.current || !snapshot?.messages.length) return
    setError('')
    try {
      const next = await api.neural.clearChat({ expectedAccountId: accountId })
      if (alive.current) {
        setSnapshot(next)
        setDrafts({})
        setDismissedProposals({})
        setReviewedAction(null)
        setReviewedProduction(null)
        setProductionConsent(null)
        setActionNotice('')
      }
    } catch (err) {
      if (alive.current) setError(err instanceof Error ? err.message : 'Não foi possível limpar a conversa.')
    }
  }

  function actionMatchesSuggestion(plan: NeuralLockActionView, suggestion: NeuralChatEditorActionSuggestion) {
    const typed = parseNeuralEditorAction(plan.action ?? { op: 'set_clip_lock', clipId: plan.clipId, locked: true })
    return plan.projectId === suggestion.projectId && plan.editorProjectId === suggestion.editorProjectId &&
      plan.clipId === suggestion.action.clipId && plan.expectedVersion === suggestion.expectedVersion &&
      typed !== null && JSON.stringify(typed) === JSON.stringify(suggestion.action)
  }

  function suggestionIsCurrent(suggestion: NeuralChatEditorActionSuggestion) {
    return contextEnabled && mode === 'ai' && parseScopeKey(target).scope === 'project' &&
      parseScopeKey(target).targetId === suggestion.projectId && snapshot?.messages.some(message =>
        message.editorActionSuggestions?.some(item => item.id === suggestion.id))
  }

  async function reviewEditorSuggestion(suggestion: NeuralChatEditorActionSuggestion) {
    if (sending || loading || actionBusyRef.current || !suggestionIsCurrent(suggestion) || reviewedAction || reviewedProduction) return
    const key = currentContextKey
    actionBusyRef.current = true
    setActionBusy(true)
    setError('')
    setActionNotice('')
    try {
      const plan = await api.neural.proposeEditorAction({
        expectedAccountId: accountId,
        projectId: suggestion.projectId, editorProjectId: suggestion.editorProjectId,
        expectedVersion: suggestion.expectedVersion, action: suggestion.action,
      })
      if (!alive.current || liveContextKey.current !== key) return
      if (plan.state !== 'proposed' || !actionMatchesSuggestion(plan, suggestion) || !plan.planId || !plan.planHash ||
          !Number.isFinite(plan.expiresAt) || plan.expiresAt <= Date.now()) {
        throw new Error('O plano retornado não corresponde à proposta. Consulte o histórico de ações.')
      }
      setReviewedAction({ suggestionId: suggestion.id, key, plan })
    } catch (err) {
      if (alive.current && liveContextKey.current === key) setError(err instanceof Error ? err.message : 'Não foi possível revisar a proposta.')
    } finally {
      actionBusyRef.current = false
      if (alive.current) setActionBusy(false)
    }
  }

  async function confirmEditorSuggestion(suggestion: NeuralChatEditorActionSuggestion) {
    if (sending || loading || actionBusyRef.current || !suggestionIsCurrent(suggestion) ||
      !reviewedAction || reviewedAction.suggestionId !== suggestion.id || reviewedAction.key !== currentContextKey ||
      !actionMatchesSuggestion(reviewedAction.plan, suggestion)) return
    const { plan, key } = reviewedAction
    setReviewedAction(null)
    // Consume the temporary affordance before dispatch. No automatic retry on cancellation/uncertainty.
    setSnapshot(prev => prev ? { ...prev, messages: prev.messages.map(({ editorActionSuggestions: _discard, productionActionSuggestions: _discardProduction, ...message }) => message) } : prev)
    if (plan.expiresAt <= Date.now()) {
      setError('A proposta expirou. Consulte o histórico antes de solicitar outra.')
      return
    }
    actionBusyRef.current = true
    setActionBusy(true)
    setError('')
    setActionNotice('')
    try {
      const result = await api.neural.confirmLockAction({
        expectedAccountId: accountId, projectId: plan.projectId, editorProjectId: plan.editorProjectId,
        planId: plan.planId, planHash: plan.planHash,
      })
      if (!alive.current || liveContextKey.current !== key) return
      if (result.planId !== plan.planId || result.planHash !== plan.planHash || !actionMatchesSuggestion(result, suggestion)) {
        throw new Error('Resultado não corresponde ao plano revisado.')
      }
      setActionNotice(result.state === 'succeeded' && hasVerifiedActionReceipt(result)
        ? 'Alteração confirmada no histórico. Atualize a timeline para conferir.'
        : 'Execução não comprovada. Consulte o histórico de Ações locais antes de tentar novamente.')
    } catch {
      if (alive.current && liveContextKey.current === key) setError('Resultado não confirmado. Consulte o histórico de Ações locais; não reenvie a alteração.')
    } finally {
      actionBusyRef.current = false
      if (alive.current) setActionBusy(false)
    }
  }

  function currentProduction(suggestion: NeuralChatProductionSuggestion) {
    return contextEnabled&&mode==='ai'&&parseScopeKey(target).scope==='project'&&parseScopeKey(target).targetId===suggestion.projectId&&
      snapshot?.messages.some(message=>message.productionActionSuggestions?.some(item=>item.id===suggestion.id))
  }
  async function reviewProduction(suggestion: NeuralChatProductionSuggestion) {
    if(sending||loading||actionBusyRef.current||reviewedAction||reviewedProduction||!currentProduction(suggestion))return
    const action=parseNeuralProductionAction(productionEdits[suggestion.id]??suggestion.action)
    if(!action)return
    const key=currentContextKey
    actionBusyRef.current=true;setActionBusy(true);setError('');setActionNotice('')
    try{
      const plan=await api.neural.proposeProductionAction({expectedAccountId:accountId,projectId:suggestion.projectId,action})
      if(!alive.current||liveContextKey.current!==key)return
      if(plan.projectId!==suggestion.projectId||plan.actionKind!==suggestion.action.kind||plan.state!=='proposed'||plan.expiresAt<=Date.now())throw Error()
      setReviewedProduction({suggestionId:suggestion.id,key,plan})
    }catch{if(alive.current&&liveContextKey.current===key)setError('Não foi possível preparar a produção. Confira os campos, se Ações está ativa e o estado do projeto.')}
    finally{actionBusyRef.current=false;if(alive.current)setActionBusy(false)}
  }
  async function confirmProduction(suggestion: NeuralChatProductionSuggestion) {
    const reviewed=reviewedProduction
    if(sending||loading||actionBusyRef.current||!reviewed||reviewed.key!==currentContextKey||reviewed.suggestionId!==suggestion.id||
      !currentProduction(suggestion)||reviewed.plan.expiresAt<=Date.now())return
    const {plan,key}=reviewed
    setReviewedProduction(null)
    setSnapshot(prev=>prev?{...prev,messages:prev.messages.map(({editorActionSuggestions:_editor,productionActionSuggestions:_production,...message})=>message)}:prev)
    actionBusyRef.current=true;setActionBusy(true);setError('');setActionNotice('')
    try{
      const result=await api.neural.confirmProductionAction({expectedAccountId:accountId,projectId:plan.projectId,planId:plan.id,planHash:plan.hash})
      if(!alive.current||liveContextKey.current!==key)return
      if(result.id!==plan.id||result.hash!==plan.hash||result.projectId!==plan.projectId)throw Error()
      setActionNotice(result.state==='observed'?'Resultado canônico observado. Confira Produção e publicação.':
        result.state==='submitted'?'Submissão registrada, não concluída. Consulte o histórico.':
        result.state==='rejected'?'Recusada antes de qualquer efeito. Nada foi enviado.':
        result.state==='proposed'?'Confirmação cancelada, nenhum trabalho iniciado.':'Resultado não confirmado. Consulte o histórico.')
    }catch{if(alive.current&&liveContextKey.current===key)setError('Resultado não confirmado. Não repita; consulte Produção e publicação.')}
    finally{actionBusyRef.current=false;if(alive.current)setActionBusy(false)}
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

            {message.voiceAudio ? <VoiceAudioPlayer audio={message.voiceAudio} variant="bubble" /> : null}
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

            {message.projectContextReceipt && (
              <p className="neural-msg-foot" role="status">
                Contexto do projeto: {message.projectContextReceipt.status === 'unavailable' ? 'indisponível'
                  : message.projectContextReceipt.status === 'partial' ? 'parcial' : 'consultado'}
                {' · '}{message.projectContextReceipt.successfulTools.length}/{message.projectContextReceipt.attemptedTools.length} consultas concluídas
              </p>
            )}

            {message.productionActionSuggestions?.map(suggestion => (
              <div key={suggestion.id} className="neural-proposal-card">
                <div className="neural-proposal-head"><strong>{suggestion.label}</strong><span>Proposta de produção</span></div>
                {suggestion.action.kind==='generate_flow_reference'?<p>Gerar uma referência elegível do Flow; custo e vínculo revalidados pelo Atlas.</p>:<>
                  {'title' in suggestion.action&&<p>{suggestion.action.title}</p>}
                  {'scheduledDate' in suggestion.action&&<p>Agenda local: {suggestion.action.scheduledDate}</p>}
                  {['save_publication_draft','schedule_video','schedule_short'].includes(suggestion.action.kind)&&<p className="neural-msg-foot">Não realiza publicação externa.</p>}
                </>}
                {reviewedProduction?.suggestionId===suggestion.id&&reviewedProduction.key===currentContextKey?<div>
                  {reviewedProduction.plan.detail.map((line,i)=><p key={i} className="neural-msg-body">{line}</p>)}
                  <div className="neural-proposal-actions">
                    <button type="button" className="neural-btn-confirm" disabled={actionBusy||sending||!currentProduction(suggestion)} onClick={()=>void confirmProduction(suggestion)}>Confirmar no sistema</button>
                    <button type="button" className="neural-btn-candidate" disabled={actionBusy} onClick={()=>setReviewedProduction(null)}>Encerrar revisão</button>
                  </div>
                </div>:<>
                  {(neuralActionSpec(suggestion.action.kind)?.fields.length??0)>0&&<NeuralActionFields spec={neuralActionSpec(suggestion.action.kind)!}
                    action={productionEdits[suggestion.id]??suggestion.action} disabled={actionBusy||sending||!!reviewedProduction||!!reviewedAction}
                    onChange={next=>setProductionEdits(prev=>({...prev,[suggestion.id]:next}))}/>}
                  <button type="button" className="neural-btn-confirm" disabled={actionBusy||sending||!!reviewedProduction||!!reviewedAction||!currentProduction(suggestion)||!parseNeuralProductionAction(productionEdits[suggestion.id]??suggestion.action)} onClick={()=>void reviewProduction(suggestion)}>Revisar proposta</button>
                </>}
              </div>
            ))}

            {message.editorActionSuggestions?.map(suggestion => (
              <div key={suggestion.id} className="neural-proposal-card">
                <div className="neural-proposal-head">
                  <strong>{suggestion.clipLabel}</strong>
                  <span>Proposta de edição</span>
                </div>
                <p>{describeNeuralEditorAction(suggestion.action)}</p>
                <p className="neural-msg-foot">Timeline · revisão {suggestion.expectedVersion}. Sem execução automática.</p>
                {reviewedAction?.suggestionId === suggestion.id && reviewedAction.key === currentContextKey ? (
                  <div className="neural-proposal-actions">
                    <button type="button" className="neural-btn-confirm"
                      disabled={actionBusy || sending || !suggestionIsCurrent(suggestion)}
                      onClick={() => void confirmEditorSuggestion(suggestion)}>
                      Confirmar no sistema
                    </button>
                    <button type="button" className="neural-btn-candidate" disabled={actionBusy}
                      onClick={() => {
                        setReviewedAction(null)
                        setActionNotice('Revisão encerrada sem executar. O plano fica no histórico.')
                      }}>Encerrar revisão</button>
                  </div>
                ) : (
                  <button type="button" className="neural-btn-confirm"
                    disabled={actionBusy || sending || !!reviewedAction || !!reviewedProduction || !suggestionIsCurrent(suggestion)}
                    onClick={() => void reviewEditorSuggestion(suggestion)}>Revisar proposta</button>
                )}
              </div>
            ))}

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

            {!message.editorActionTurn && !message.savedMemory && (!message.proposals || message.proposals.length === 0) && (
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

      {actionNotice && <p role="status" className="neural-msg-foot">{actionNotice}</p>}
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
        {mode === 'ai' && parseScopeKey(target).scope === 'project' && attachedImages.length === 0 && (
          <label className="neural-chat-field">
            <span>
              <input
                type="checkbox"
                checked={contextConsentKey === currentContextKey}
                disabled={sending || loading || !contextEnabled || !selectedProvider?.ready}
                onChange={(event) => { setContextConsentKey(event.target.checked ? currentContextKey : null); setActionConsentKey(null); setProductionConsent(null) }}
              /> Consultar dados do projeto neste envio (somente leitura)
            </span>
            <small>Envia um resumo do projeto à IA escolhida. Precisa do Contexto ativo. Não altera nada.</small>
          </label>
        )}
        {mode === 'ai' && parseScopeKey(target).scope === 'project' && attachedImages.length === 0 && (
          <label className="neural-chat-field">
            <span>
              <input type="checkbox" checked={actionConsentKey === currentContextKey}
                disabled={sending || loading || actionBusy || !contextEnabled || !selectedProvider?.editorProposalsReady}
                onChange={event => { setActionConsentKey(event.target.checked ? currentContextKey : null); setContextConsentKey(null); setProductionConsent(null) }}
              /> Sugerir alterações de edição neste envio
            </span>
            <small>Envia à IA uma lista limitada de clipes e consome tokens. Precisa de Contexto e Ações ativos, com Codex ou Claude via API. Você revisa antes de aplicar.</small>
          </label>
        )}
        {mode==='ai'&&parseScopeKey(target).scope==='project'&&attachedImages.length===0&&(
          <div className="neural-chat-field">
            <label><input type="checkbox" checked={productionConsent?.key===currentContextKey&&productionConsent.kind==='read'}
              disabled={sending||loading||actionBusy||!contextEnabled||!selectedProvider?.ready}
              onChange={e=>{setProductionConsent(e.target.checked?{key:currentContextKey,kind:'read'}:null);setActionConsentKey(null);setContextConsentKey(null)}}/> Consultar produção neste envio</label>
            <small>Geração, GPU e calendário. Só leitura.</small>
            <label><input type="checkbox" checked={productionConsent?.key===currentContextKey&&productionConsent.kind==='suggest'}
              disabled={sending||loading||actionBusy||!contextEnabled||!selectedProvider?.editorProposalsReady}
              onChange={e=>{setProductionConsent(e.target.checked?{key:currentContextKey,kind:'suggest'}:null);setActionConsentKey(null);setContextConsentKey(null)}}/> Sugerir ações de produção</label>
            <small>Envia um resumo à IA e exige sua confirmação. Precisa de Contexto e Ações ativos, com Codex ou Claude via API. Não aluga GPU sozinha.</small>
          </div>
        )}
        {mode === 'ai' && attachedImages.length === 0 && (
          <label className="neural-chat-field">
            <span>
              <input type="checkbox" checked={webResearch} disabled={sending || loading}
                onChange={(event) => setWebResearch(event.target.checked)} /> Pesquisar na internet
            </span>
          </label>
        )}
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
        <VoiceErrorNotice message={voice.error} onDismiss={voice.clearError} />
        {voiceDraft ? (
          <VoiceAudioPlayer
            audio={voiceDraft}
            variant="draft"
            label="Áudio gravado"
            disabled={sending}
            onRemove={clearVoiceDraft}
          />
        ) : null}
        <VoiceRecordingBar
          status={voice.status}
          elapsedSec={voice.elapsedSec}
          levels={voice.levels}
          compact
          canSendDirect={
            !sending &&
            !actionBusy &&
            !loading &&
            (mode === 'local' || Boolean(selectedProvider?.ready))
          }
          onCancel={voice.cancelRecording}
          onStopToEdit={() => void handleVoiceStopToEdit()}
          onSendDirect={() => void handleVoiceSendDirect()}
        />
        <VoiceConversationPanel conversation={conversation} />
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
              if (!voice.isActive) void submit('chat')
            }
          }}
          placeholder={
            attachedImages.length > 0
              ? 'Opcional: diga o foco (ex.: plateia, baterista, guitarrista, show de luzes) ou clique em Estudar fotos…'
              : mode === 'ai'
                ? 'Escreva, grave um áudio, anexe fotos de exemplo ou mande direto para a memória…'
                : 'Consulte o que o cérebro sabe, escreva ou grave um áudio para guardar (0 tokens)…'
          }
        />
        <div className="neural-chat-composer-bar">
          <div className="neural-chat-composer-left">
            <button
              type="button"
              className="neural-btn-attach"
              disabled={sending || loading || voice.isActive || attachedImages.length >= MAX_ATTACHED_IMAGES}
              title="Anexar até 10 prints/fotos de exemplo para a IA estudar com visão e extrair ideias"
              onClick={() => void pickExampleImages()}
            >
              <ImagePlus size={14} aria-hidden="true" />
              <span>{attachedImages.length > 0 ? `Fotos (${attachedImages.length})` : 'Estudar fotos'}</span>
            </button>
            <button
              type="button"
              className="neural-btn-memory"
              disabled={sending || loading || voice.isActive || actionBusy || actionConsentKey === currentContextKey || !input.trim() || attachedImages.length > 0}
              title="Salva direto na memória deste escopo sem gastar tokens de IA"
              onClick={() => void submit('save_memory')}
            >
              <BrainCircuit size={14} aria-hidden="true" />
              <span>Mandar para memória</span>
            </button>
            {mode === 'ai' && parseScopeKey(target).scope === 'project' && (
              <button
                type="button"
                className="neural-btn-memory"
                disabled={sending || loading || voice.isActive || !input.trim()}
                title="Abre o Editor deste projeto com este texto no chat da IA"
                onClick={() => void openInEditorAi()}
              >
                <Clapperboard size={14} aria-hidden="true" />
                <span>Levar ao Editor</span>
              </button>
            )}
          </div>
          <div className="neural-chat-composer-left">
            {!voice.isActive && !conversation.isActive ? (
              <>
                <VoiceRecordButton
                  size="icon"
                  disabled={sending || loading || actionBusy}
                  onClick={() => void voice.startRecording()}
                />
                <VoiceConversationButton
                  conversation={conversation}
                  disabled={sending || loading || actionBusy || (mode === 'ai' && !selectedProvider?.ready)}
                />
              </>
            ) : null}
            <button
              type="submit"
              className="neural-btn-send"
              disabled={
                sending ||
                actionBusy ||
                loading ||
                voice.isActive ||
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
        </div>
      </form>
    </aside>
  )
}
