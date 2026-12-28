import { useCallback, useEffect, useRef, useState } from 'react'
import {
  BrainCircuit,
  Check,
  CheckCheck,
  ExternalLink,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  Plus,
  ShieldAlert,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import type { LiveDirectorNeuralPanelSnapshot } from '@shared/liveDirector/contracts'
import type { NeuralChatMemoryProposal } from '@shared/neural/contracts'
import { composeVoiceAndText } from '@shared/voice/voiceInput'
import { getAtlasApi } from '../../lib/api'
import { useVoiceRecorder } from '../../hooks/useVoiceRecorder'
import { VoiceErrorNotice, VoiceRecordButton, VoiceRecordingBar } from '../voice/VoiceComposerControls'
import { LiveDirectorNeuralChat } from './LiveDirectorNeuralChat'
import {
  getVisualStudyState,
  runVisualStudyInBackground,
  subscribeVisualStudy,
  updateVisualStudyState,
} from './liveDirectorVisualStudyStore'

const fieldCls =
  'min-h-9 w-full rounded-lg border border-border-soft bg-input px-3 py-2 text-body-sm text-text placeholder:text-muted-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'
const btnPrimaryCls =
  'inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-accent px-3.5 text-body-sm font-semibold text-on-accent transition-colors hover:bg-accent-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'
const btnSubtleCls =
  'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-card px-2.5 text-xs font-medium text-text transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'

const ANTI_ERROR_PRESETS: Array<{
  id: string
  chip: string
  category: string
  title: string
  text: string
}> = [
  {
    id: 'audience_back_to_stage',
    chip: 'Plateia de costas pro palco',
    category: 'Erro evitado',
    title: 'Nunca mostrar plateia de costas para o palco',
    text: 'PROIBIÇÃO ABSOLUTA: nunca gerar plateia, fãs ou público de costas para o palco. Para mostrar rostos, sorrisos, palmas ou reações da plateia, usar câmera em contra-plano A PARTIR do palco olhando para fora (palco, estrutura de luz e banda atrás da câmera, 100% fora do quadro; nunca anexar Palco com Todos atrás dos rostos). Quando o palco aparecer ao fundo, 100% da plateia deve estar vista apenas por trás (nucas, ombros, silhuetas e mãos voltadas para o palco).',
  },
  {
    id: 'offstage',
    chip: 'Cantor fora do palco',
    category: 'Erro evitado',
    title: 'Nunca colocar cantor fora do palco',
    text: 'Em planos médios e closes, cortar sempre acima da borda frontal do palco — nunca mostrar o degrau ou frente do palco atrás da cintura do cantor. Em planos abertos, mostrar o cantor de corpo inteiro pisando em cima do tablado, bem recuado da borda.',
  },
  {
    id: 'band_missing',
    chip: 'Banda sumiu',
    category: 'Erro evitado',
    title: 'Banda oficial sempre ativa no palco',
    text: 'Manter todos os músicos oficiais da BandSheet tocando ativamente atrás do cantor em suas posições fixas do Palco com Todos; nunca deixar bateria, amplificadores ou palco vazio sem músicos.',
  },
  {
    id: 'intruder_prop',
    chip: 'Violão / objeto intruso',
    category: 'Erro evitado',
    title: 'Respeitar rig físico travado do cantor',
    text: 'Seguir rigorosamente o microfone (pedestal fixo ou sem fio) e o instrumento travados do cantor; nunca inventar violão, guitarra ou pedestal aparecendo ou sumindo entre cortes.',
  },
  {
    id: 'lipsync_face_too_far',
    chip: 'Rosto longe no LipSync / olhos',
    category: 'Erro evitado',
    title: 'Manter rosto grande e próximo no LipSync (evitar olhos deformados)',
    text: 'PROXIMIDADE FACIAL LIPSYNC (LTX-2.3): em 100% dos cortes vocais LipSync (solo ou dueto), enquadrar estritamente do peito/ombros para cima (75–105mm) com rosto, olhos e boca grandes e nítidos. Jamais usar cintura para cima (waist-up), corpo inteiro, chão/borda do palco, teto/truss ou tentar encaixar todos os músicos da banda de ponta a ponta em cortes vocais — deixar alas externas da banda fora do recorte.',
  },
  {
    id: 'too_distant_wide',
    chip: 'Cenas muito de longe',
    category: 'Erro evitado',
    title: 'Evitar excesso de cenas muito de longe',
    text: 'LIMITE DE PLANOS DISTANTES: evitar câmeras muito recuadas atrás da plateia (24–28mm com banda e cantor minúsculos) e planos abertos/waist-up em LipSync que deformam os olhos no LTX-2.3. Manter no máximo 1 plano aberto pontual no show inteiro e ZERO planos distantes em cortes vocais LipSync; substituir por closes do peito/ombros para cima no cantor, banda de perto e reações próximas da plateia em contra-plano.',
  },
  {
    id: 'stage_mismatch',
    chip: 'Luz / cenário incoerente',
    category: 'Erro evitado',
    title: 'Manter luz e cenário do Palco com Todos',
    text: 'Preservar fielmente a arquitetura do cenário, a paleta de luz e o figurino aprovados no Palco com Todos em todos os ângulos de câmera do show.',
  },
]

const SCOPE_LABELS: Record<'project' | 'artist' | 'user', string> = {
  project: 'Este show',
  artist: 'Cantor',
  user: 'Todos os shows',
}

export interface LiveDirectorNeuralDrawerProps {
  open: boolean
  projectId: string
  artistName: string
  hasChannel: boolean
  prefillText?: string
  prefillImage?: { sceneNumber: number; version: number; filePath: string } | null
  onClose: () => void
  onOpenFullNeural: () => void
  onCountsChanged: (counts: { enabled: boolean; confirmedCount: number; candidateCount: number }) => void
}

/**
 * Painel lateral rápido do Atlas Neural dentro do Live Director (padrão Luz ambiente):
 * exibe regras ativas, confirma aprendizados automáticos e permite registrar regras
 * ou erros evitados em 1 clique sem sair da mesa de direção.
 */
export function LiveDirectorNeuralDrawer({
  open,
  projectId,
  artistName,
  hasChannel,
  prefillText = '',
  prefillImage = null,
  onClose,
  onOpenFullNeural,
  onCountsChanged,
}: LiveDirectorNeuralDrawerProps) {
  const api = getAtlasApi()
  const [panel, setPanel] = useState<LiveDirectorNeuralPanelSnapshot | null>(null)
  const [loading, setLoading] = useState(false)
  const [busyKey, setBusyKey] = useState<string | null>(null)
  const [scope, setScope] = useState<'user' | 'artist' | 'project'>(hasChannel ? 'artist' : 'project')
  const [category, setCategory] = useState('Erro evitado')
  const [ruleText, setRuleText] = useState('')
  const [markedImage, setMarkedImage] = useState<{
    sceneNumber: number
    version: number
    filePath: string
  } | null>(null)
  const [pickerOpen, setPickerOpen] = useState(false)
  const [thumbs, setThumbs] = useState<Record<string, string>>({})
  const [studyState, setStudyState] = useState(() => getVisualStudyState(projectId))
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  const voice = useVoiceRecorder({ persistAudio: false })
  const voiceActiveRef = useRef(false)
  voiceActiveRef.current = voice.isActive

  useEffect(() => {
    setStudyState(getVisualStudyState(projectId))
    return subscribeVisualStudy(() => {
      setStudyState(getVisualStudyState(projectId))
    })
  }, [projectId])

  const studyOpen = studyState.open
  const studyImages = studyState.images
  const studyNote = studyState.note
  const studyScope = studyState.scope
  const studyProposals = studyState.proposals
  const studySummary = studyState.summary
  const studySavedIds = studyState.savedIds
  const effectiveBusyKey = busyKey ?? (studyState.running ? 'visual-study' : null)
  const displayError = error || studyState.error
  const displayFeedback = feedback || studyState.feedback
  const onCountsChangedRef = useRef(onCountsChanged)
  onCountsChangedRef.current = onCountsChanged
  const requestedThumbsRef = useRef<Set<string>>(new Set())

  const syncPanel = useCallback((next: LiveDirectorNeuralPanelSnapshot) => {
    setPanel(next)
    onCountsChangedRef.current({
      enabled: next.enabled,
      confirmedCount: next.confirmedCount,
      candidateCount: next.candidateCount,
    })
  }, [])

  const refresh = useCallback(async () => {
    if (!projectId) return
    setLoading(true)
    setError('')
    try {
      const next = await api.liveDirector.getNeuralPanel(projectId)
      syncPanel(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível carregar o Atlas Neural.')
    } finally {
      setLoading(false)
    }
  }, [api, projectId, syncPanel])

  useEffect(() => {
    requestedThumbsRef.current.clear()
    setThumbs({})
  }, [projectId])

  useEffect(() => {
    if (!open) return
    setFeedback('')
    setError('')
    setScope(hasChannel ? 'artist' : 'project')
    if (prefillText.trim()) {
      setRuleText(prefillText.trim())
    }
    setMarkedImage(prefillImage ?? null)
    setPickerOpen(false)
    void refresh()
  }, [open, hasChannel, prefillText, prefillImage, refresh])

  // Carrega miniaturas locais sem refazer IPC em cascata (Set em ref evita loop O(N²)).
  useEffect(() => {
    if (!open) return
    const toLoad: string[] = []
    if (markedImage?.filePath) toLoad.push(markedImage.filePath)
    for (const rule of panel?.rules ?? []) {
      if (rule.rejectedImagePath) toLoad.push(rule.rejectedImagePath)
    }
    if (pickerOpen) {
      for (const img of (panel?.galleryImages ?? []).slice(0, 24)) {
        toLoad.push(img.filePath)
      }
    }
    let active = true
    for (const filePath of toLoad) {
      if (requestedThumbsRef.current.has(filePath)) continue
      requestedThumbsRef.current.add(filePath)
      void api.dialog
        .readImageDataUrl(filePath)
        .then((url) => {
          if (active && url) setThumbs((prev) => (prev[filePath] === url ? prev : { ...prev, [filePath]: url }))
        })
        .catch(() => {
          requestedThumbsRef.current.delete(filePath)
        })
    }
    return () => {
      active = false
    }
  }, [api, open, markedImage, panel?.rules, panel?.galleryImages, pickerOpen])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busyKey && !voiceActiveRef.current) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, busyKey, onClose])

  // O painel continua montado quando fecha: a gravação precisa soltar o microfone aqui.
  const { cancelRecording } = voice
  useEffect(() => {
    if (!open) cancelRecording()
  }, [open, cancelRecording])

  if (!open) return null

  async function handleEnableNeural() {
    if (!panel?.accountId || busyKey) return
    setBusyKey('enable')
    setError('')
    try {
      await api.neural.setEnabled({ expectedAccountId: panel.accountId, enabled: true })
      await refresh()
      setFeedback('Atlas Neural ativado! Agora suas regras e aprendizados guiam todos os prompts.')
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível ativar o Atlas Neural.')
    } finally {
      setBusyKey(null)
    }
  }

  async function handleSaveRule(payload: {
    scope: 'user' | 'artist' | 'project'
    category: string
    title: string
    text: string
    key: string
    rejectedImagePath?: string | null
    rejectedSceneNumber?: number | null
  }) {
    if (!projectId || busyKey) return
    setBusyKey(payload.key)
    setError('')
    setFeedback('')
    try {
      const next = await api.liveDirector.saveNeuralRule({
        projectId,
        scope: payload.scope,
        category: payload.category,
        title: payload.title,
        text: payload.text,
        confirmImmediately: true,
        ...(payload.rejectedImagePath ? { rejectedImagePath: payload.rejectedImagePath } : {}),
        ...(payload.rejectedSceneNumber ? { rejectedSceneNumber: payload.rejectedSceneNumber } : {}),
      })
      syncPanel(next)
      if (payload.key === 'custom') {
        setRuleText('')
        setMarkedImage(null)
        setPickerOpen(false)
      }
      setFeedback(`Regra salva e ativa no Atlas Neural (${SCOPE_LABELS[payload.scope]}).`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar a regra no Atlas Neural.')
    } finally {
      setBusyKey(null)
    }
  }

  async function handleReview(
    memoryId: string,
    revision: string,
    decision: 'confirmed' | 'dismissed' | 'deleted',
  ) {
    if (!projectId || busyKey) return
    setBusyKey(`${decision}:${memoryId}`)
    setError('')
    setFeedback('')
    try {
      const next = await api.liveDirector.reviewNeuralRule({
        projectId,
        memoryId,
        expectedRevision: revision,
        decision,
      })
      syncPanel(next)
      setFeedback(
        decision === 'confirmed'
          ? 'Aprendizado confirmado — já está ativo nos próximos prompts!'
          : decision === 'dismissed'
            ? 'Sugestão descartada.'
            : 'Regra removida.',
      )
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível atualizar esta memória.')
    } finally {
      setBusyKey(null)
    }
  }

  async function handlePickStudyImages() {
    if (effectiveBusyKey || studyImages.length >= 10) return
    setError('')
    try {
      const picked = await api.dialog.selectImages({
        title: 'Selecionar até 10 fotos de exemplo para o Atlas Neural estudar',
      })
      if (!picked?.length) return
      const seen = new Set(studyImages.map((img) => img.path.toLowerCase()))
      const remaining = 10 - studyImages.length
      const fresh = picked.filter((p) => p && !seen.has(p.toLowerCase())).slice(0, remaining)
      const loaded = await Promise.all(
        fresh.map(async (filePath) => ({
          path: filePath,
          name: filePath.split(/[\\/]/).pop() || filePath,
          dataUrl: await api.dialog.readImageDataUrl(filePath).catch(() => null),
        })),
      )
      updateVisualStudyState(projectId, (prev) => ({
        ...prev,
        open: true,
        error: '',
        images: [...prev.images, ...loaded].slice(0, 10),
      }))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível selecionar imagens de exemplo.')
    }
  }

  async function handleRunVisualStudy() {
    if (!panel?.accountId || studyImages.length === 0 || effectiveBusyKey) return
    setError('')
    setFeedback('')
    await runVisualStudyInBackground({
      projectId,
      accountId: panel.accountId,
      api,
    })
  }

  async function handleSaveStudyProposals(items: NeuralChatMemoryProposal[]) {
    if (!projectId || effectiveBusyKey || items.length === 0) return
    setBusyKey('save-study')
    setError('')
    setFeedback('')
    try {
      let latestPanel: LiveDirectorNeuralPanelSnapshot | null = null
      const savedNow: Record<string, true> = {}
      const targetScope = studyScope === 'artist' && hasChannel ? 'artist' : 'user'
      for (const item of items) {
        latestPanel = await api.liveDirector.saveNeuralRule({
          projectId,
          scope: targetScope,
          category: item.category || 'Ideias',
          title: item.title,
          text: item.text,
          confirmImmediately: true,
        })
        savedNow[item.id] = true
      }
      if (latestPanel) syncPanel(latestPanel)
      updateVisualStudyState(projectId, (prev) => ({
        ...prev,
        savedIds: { ...prev.savedIds, ...savedNow },
      }))
      setFeedback(`${items.length} ideia(s) salva(s) e ativa(s) no Atlas Neural (${SCOPE_LABELS[targetScope]}).`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Não foi possível salvar as ideias extraídas.')
    } finally {
      setBusyKey(null)
    }
  }

  const candidates = (panel?.rules ?? []).filter((r) => r.status === 'candidate')
  const confirmed = (panel?.rules ?? []).filter((r) => r.status === 'confirmed')
  const confirmedTitleSet = new Set(confirmed.map((r) => r.title.trim().toLowerCase()))

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="live-director-neural-title"
      className="fixed inset-0 z-50 flex justify-end bg-bg/75 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget && !busyKey) onClose()
      }}
    >
      <aside className="flex h-full w-full max-w-lg flex-col border-l border-border bg-elevated shadow-popover">
        {/* Cabeçalho */}
        <div className="flex items-start justify-between gap-3 border-b border-border-soft px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <BrainCircuit className="h-4.5 w-4.5 shrink-0 text-success" aria-hidden="true" />
              <h2 id="live-director-neural-title" className="font-display text-title text-text">
                Atlas Neural
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-muted">
              Regras e aprendizados ativos para <strong>{artistName}</strong> · enviados com prioridade máxima para a IA.
            </p>
          </div>
          <button
            type="button"
            aria-label="Fechar painel Atlas Neural"
            onClick={onClose}
            disabled={Boolean(busyKey)}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-text"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Corpo rolável */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {displayError && (
            <p role="alert" className="rounded-xl bg-danger/10 px-3.5 py-2.5 text-xs text-danger">
              {displayError}
            </p>
          )}
          {displayFeedback && (
            <p role="status" className="flex items-center gap-2 rounded-xl bg-success/10 px-3.5 py-2.5 text-xs text-text">
              <Check className="h-3.5 w-3.5 shrink-0 text-success" aria-hidden="true" />
              <span>{displayFeedback}</span>
            </p>
          )}

          {loading && !panel ? (
            <div className="flex items-center justify-center gap-2 py-12 text-body-sm text-muted">
              <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
              <span>Carregando memórias do Neural…</span>
            </div>
          ) : panel && !panel.enabled ? (
            <div className="rounded-2xl bg-card p-5 text-center space-y-3">
              <BrainCircuit className="mx-auto h-8 w-8 text-muted-2" aria-hidden="true" />
              <h3 className="text-body-lg font-semibold text-text">Atlas Neural desativado</h3>
              <p className="text-body-sm text-muted">
                Ative para o Live Director aprender automaticamente com seus ajustes, lembrar regras anti-erro e aplicar tudo nos próximos shows.
              </p>
              {panel.accountId ? (
                <button
                  type="button"
                  className={btnPrimaryCls}
                  disabled={Boolean(busyKey)}
                  onClick={() => void handleEnableNeural()}
                >
                  {busyKey === 'enable' ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <BrainCircuit className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>Ativar Atlas Neural agora</span>
                </button>
              ) : (
                <button type="button" className={btnSubtleCls} onClick={onOpenFullNeural}>
                  Abrir página do Atlas Neural
                </button>
              )}
            </div>
          ) : (
            <>
              {panel?.accountId ? (
                <LiveDirectorNeuralChat
                  accountId={panel.accountId}
                  projectId={projectId}
                  disabled={Boolean(effectiveBusyKey)}
                  onMemoryChanged={() => void refresh()}
                />
              ) : null}

              {/* 1. Atalhos 1-clique anti-erro */}
              <section className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-body-sm font-semibold text-text">Registrar erro para nunca mais repetir</h3>
                  <span className="text-xs text-muted-2">1 clique</span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {ANTI_ERROR_PRESETS.map((preset) => {
                    const isAlreadyActive = confirmedTitleSet.has(preset.title.trim().toLowerCase())
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        disabled={Boolean(busyKey) || isAlreadyActive}
                        title={isAlreadyActive ? 'Regra já ativa no Atlas Neural' : preset.title}
                        onClick={() =>
                          void handleSaveRule({
                            scope: 'user',
                            category: preset.category,
                            title: preset.title,
                            text: preset.text,
                            key: `preset:${preset.id}`,
                          })
                        }
                        className={
                          isAlreadyActive
                            ? 'inline-flex h-8 items-center gap-1.5 rounded-lg border border-success/35 bg-success/10 px-2.5 text-xs font-medium text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-90'
                            : 'inline-flex h-8 items-center gap-1.5 rounded-lg border border-border-soft bg-card px-2.5 text-xs font-medium text-text transition-colors hover:border-accent/50 hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/70 disabled:opacity-45'
                        }
                      >
                        {busyKey === `preset:${preset.id}` ? (
                          <Loader2 className="h-3 w-3 animate-spin text-accent" aria-hidden="true" />
                        ) : isAlreadyActive ? (
                          <Check className="h-3 w-3 text-success" aria-hidden="true" />
                        ) : (
                          <ShieldAlert className="h-3 w-3 text-caution" aria-hidden="true" />
                        )}
                        <span>{preset.chip}</span>
                        {isAlreadyActive && (
                          <span className="text-xs font-semibold text-success">· Ativa</span>
                        )}
                      </button>
                    )
                  })}
                </div>
              </section>

              {/* 1.5. Estudar imagens de exemplo com Visão IA → guardar ideias abstratas */}
              <section className="space-y-2.5 border-t border-border-soft pt-4">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-body-sm font-semibold text-text">Estudar fotos de exemplo (Visão IA)</h3>
                    <p className="text-[11px] text-muted">
                      Suba prints de plateia, baterista, guitarrista ou show de luzes — a IA extrai ideias reutilizáveis sem copiar roupa/gênero.
                    </p>
                  </div>
                  <button
                    type="button"
                    className={btnSubtleCls}
                    disabled={Boolean(effectiveBusyKey)}
                    onClick={() => void handlePickStudyImages()}
                  >
                    <ImagePlus className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
                    <span>{studyImages.length > 0 ? `Fotos (${studyImages.length}/10)` : 'Subir exemplos'}</span>
                  </button>
                </div>

                {(studyOpen || studyState.running || studyImages.length > 0 || studyProposals.length > 0 || studySummary) && (
                  <div className="space-y-2.5 rounded-xl border border-border-soft bg-card p-3">
                    {studyState.running && (
                      <div role="status" className="flex items-center gap-2 rounded-lg bg-elevated px-3 py-2 text-xs text-text">
                        <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-accent" aria-hidden="true" />
                        <span>Analisando imagens com Visão IA… pode fechar este painel que o estudo continua salvo.</span>
                      </div>
                    )}
                    {studyImages.length > 0 && (
                      <>
                        <div className="flex flex-wrap gap-1.5">
                          {studyImages.map((img) => (
                            <div
                              key={img.path}
                              title={img.name}
                              className="relative h-12 w-16 overflow-hidden rounded-lg border border-border-soft bg-elevated"
                            >
                              {img.dataUrl ? (
                                <img src={img.dataUrl} alt={img.name} className="h-full w-full object-cover" />
                              ) : (
                                <span className="flex h-full w-full items-center justify-center p-1 text-[10px] text-muted">
                                  {img.name.slice(0, 10)}
                                </span>
                              )}
                              <button
                                type="button"
                                aria-label={`Remover ${img.name}`}
                                disabled={Boolean(effectiveBusyKey)}
                                onClick={() =>
                                  updateVisualStudyState(projectId, (prev) => ({
                                    ...prev,
                                    images: prev.images.filter((item) => item.path !== img.path),
                                  }))
                                }
                                className="absolute right-0.5 top-0.5 inline-flex h-4 w-4 items-center justify-center rounded-full bg-bg/85 text-text hover:bg-danger"
                              >
                                <X className="h-2.5 w-2.5" aria-hidden="true" />
                              </button>
                            </div>
                          ))}
                        </div>
                        <input
                          type="text"
                          value={studyNote}
                          onChange={(e) =>
                            updateVisualStudyState(projectId, (prev) => ({ ...prev, note: e.target.value }))
                          }
                          disabled={Boolean(effectiveBusyKey)}
                          placeholder="Opcional: ex. plateia, baterista, guitarrista e show de luzes (separar Flow e ComfyUI)…"
                          className={fieldCls}
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <select
                            aria-label="Destino das ideias extraídas"
                            value={studyScope}
                            onChange={(e) =>
                              updateVisualStudyState(projectId, (prev) => ({
                                ...prev,
                                scope: e.target.value as 'user' | 'artist',
                              }))
                            }
                            disabled={Boolean(effectiveBusyKey)}
                            className="h-8 rounded-lg border border-border-soft bg-input px-2.5 text-xs text-text"
                          >
                            <option value="user">Salvar para Todos os shows</option>
                            {hasChannel && <option value="artist">Salvar só para {artistName}</option>}
                          </select>
                          <button
                            type="button"
                            className={btnPrimaryCls}
                            disabled={Boolean(effectiveBusyKey)}
                            onClick={() => void handleRunVisualStudy()}
                          >
                            {effectiveBusyKey === 'visual-study' ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                            ) : (
                              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            <span>
                              {busyKey === 'visual-study'
                                ? 'Estudando fotos…'
                                : `Analisar ${studyImages.length} foto(s)`}
                            </span>
                          </button>
                        </div>
                      </>
                    )}

                    {studySummary && (
                      <p className="text-xs leading-relaxed text-muted whitespace-pre-wrap">{studySummary}</p>
                    )}

                    {studyProposals.length > 0 && (() => {
                      const unsaved = studyProposals.filter((p) => !studySavedIds[p.id])
                      return (
                        <div className="space-y-2">
                          {unsaved.length >= 2 && (
                            <div className="flex items-center justify-between gap-2 rounded-lg bg-elevated px-2.5 py-2">
                              <span className="text-xs font-medium text-text">
                                {unsaved.length} ideias extraídas das fotos
                              </span>
                              <button
                                type="button"
                                className={btnPrimaryCls}
                                disabled={Boolean(busyKey)}
                                onClick={() => void handleSaveStudyProposals(unsaved)}
                              >
                                <CheckCheck className="h-3.5 w-3.5" aria-hidden="true" />
                                <span>Salvar todas ({unsaved.length})</span>
                              </button>
                            </div>
                          )}
                          {studyProposals.map((item) => {
                            const isSaved = Boolean(studySavedIds[item.id])
                            return (
                              <div
                                key={item.id}
                                className="rounded-lg border border-border-soft bg-elevated p-2.5 space-y-1.5"
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <span className="text-[10px] font-semibold uppercase tracking-wide text-accent">
                                      {item.category}
                                    </span>
                                    <p className="text-xs font-semibold text-text">{item.title}</p>
                                  </div>
                                  {isSaved ? (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-success/15 px-2 py-0.5 text-[11px] font-medium text-success">
                                      <Check className="h-3 w-3" aria-hidden="true" />
                                      Salva
                                    </span>
                                  ) : (
                                    <button
                                      type="button"
                                      className={btnSubtleCls}
                                      disabled={Boolean(busyKey)}
                                      onClick={() => void handleSaveStudyProposals([item])}
                                    >
                                      <Plus className="h-3 w-3" aria-hidden="true" />
                                      <span>Salvar</span>
                                    </button>
                                  )}
                                </div>
                                <p className="text-[11px] leading-relaxed text-muted">{item.text}</p>
                              </div>
                            )
                          })}
                        </div>
                      )
                    })()}
                  </div>
                )}
              </section>

              {/* 2. Ensinar regra livre (com opção de marcar imagem real deste show!) */}
              <form
                className="space-y-2.5 border-t border-border-soft pt-4"
                onSubmit={(e) => {
                  e.preventDefault()
                  const clean = ruleText.trim()
                  if (clean.length < 3) return
                  const prefix = markedImage ? `Evitar (Cena ${markedImage.sceneNumber}): ` : ''
                  const autoTitle =
                    `${prefix}${clean}`.length > 74
                      ? `${`${prefix}${clean}`.slice(0, 71).trim()}…`
                      : `${prefix}${clean}`
                  void handleSaveRule({
                    scope,
                    category,
                    title: autoTitle,
                    text: clean,
                    key: 'custom',
                    rejectedImagePath: markedImage?.filePath ?? null,
                    rejectedSceneNumber: markedImage?.sceneNumber ?? null,
                  })
                }}
              >
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-body-sm font-semibold text-text">Marcar imagem e ensinar o que evitar</h3>
                  {(panel?.galleryImages?.length ?? 0) > 0 && (
                    <button
                      type="button"
                      className={btnSubtleCls}
                      onClick={() => setPickerOpen((v) => !v)}
                    >
                      <ImageIcon className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
                      <span>{pickerOpen ? 'Fechar galeria' : `Escolher imagem (${panel!.galleryImages!.length})`}</span>
                    </button>
                  )}
                </div>

                {/* Seletor visual de imagens geradas do show */}
                {pickerOpen && (panel?.galleryImages?.length ?? 0) > 0 && (
                  <div className="grid max-h-48 grid-cols-3 gap-2 overflow-y-auto rounded-xl bg-card p-2">
                    {(panel!.galleryImages ?? []).slice(0, 24).map((img) => {
                      const selected = markedImage?.filePath === img.filePath
                      const src = thumbs[img.filePath]
                      return (
                        <button
                          key={img.assetId}
                          type="button"
                          onClick={() => {
                            setMarkedImage({
                              sceneNumber: img.sceneNumber,
                              version: img.version,
                              filePath: img.filePath,
                            })
                            setCategory('Erro evitado')
                            setPickerOpen(false)
                          }}
                          className={`group relative overflow-hidden rounded-lg text-left transition-all ${
                            selected ? 'ring-2 ring-accent' : 'ring-1 ring-border-soft hover:ring-border-strong'
                          }`}
                        >
                          <div className="aspect-video w-full bg-night">
                            {src ? (
                              <img src={src} alt={`Cena ${img.sceneNumber}`} className="h-full w-full object-cover" />
                            ) : (
                              <div className="flex h-full items-center justify-center text-xs text-muted-2">
                                Cena {img.sceneNumber}
                              </div>
                            )}
                          </div>
                          <div className="flex items-center justify-between bg-elevated px-1.5 py-1 text-xs tabular-nums">
                            <span className="font-medium text-text">
                              C{String(img.sceneNumber).padStart(2, '0')} · v{img.version}
                            </span>
                            {img.approvalStatus === 'rejected' && (
                              <span className="h-1.5 w-1.5 rounded-full bg-danger" title="Rejeitada" />
                            )}
                          </div>
                        </button>
                      )
                    })}
                  </div>
                )}

                {/* Prévia da imagem marcada como exemplo do que NÃO quer mais */}
                {markedImage && (
                  <div className="flex items-center gap-3 rounded-xl bg-danger/10 p-2.5">
                    <div className="h-12 w-20 shrink-0 overflow-hidden rounded-lg bg-night">
                      {thumbs[markedImage.filePath] ? (
                        <img
                          src={thumbs[markedImage.filePath]}
                          alt={`Cena ${markedImage.sceneNumber} marcada`}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <div className="flex h-full items-center justify-center text-xs text-muted-2">
                          C{markedImage.sceneNumber}
                        </div>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-semibold text-text">
                        Imagem marcada · Cena {String(markedImage.sceneNumber).padStart(2, '0')} (v{markedImage.version})
                      </p>
                      <p className="text-xs text-muted">
                        Diga abaixo o que você NÃO quer mais que apareça assim.
                      </p>
                    </div>
                    <button
                      type="button"
                      aria-label="Desmarcar imagem"
                      onClick={() => setMarkedImage(null)}
                      className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-text"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <label className="text-xs text-muted">
                    Onde aplicar
                    <select
                      className={`${fieldCls} mt-1`}
                      value={scope}
                      disabled={Boolean(busyKey)}
                      onChange={(e) => setScope(e.target.value as 'user' | 'artist' | 'project')}
                    >
                      <option value="project">Só este show</option>
                      {hasChannel && <option value="artist">Sempre para {artistName}</option>}
                      <option value="user">Todos os meus shows</option>
                    </select>
                  </label>
                  <label className="text-xs text-muted">
                    Tipo de regra
                    <select
                      className={`${fieldCls} mt-1`}
                      value={category}
                      disabled={Boolean(busyKey)}
                      onChange={(e) => setCategory(e.target.value)}
                    >
                      <option value="Erro evitado">Erro evitado (prioridade máxima)</option>
                      <option value="Continuidade de palco">Continuidade de palco</option>
                      <option value="Câmera e Enquadramento">Câmera e Enquadramento</option>
                      <option value="Figurino e Luz">Figurino e Luz</option>
                      <option value="Direção">Direção e estilo</option>
                    </select>
                  </label>
                </div>
                <VoiceErrorNotice message={voice.error} onDismiss={voice.clearError} />
                <VoiceRecordingBar
                  status={voice.status}
                  elapsedSec={voice.elapsedSec}
                  levels={voice.levels}
                  compact
                  canSendDirect={false}
                  onCancel={voice.cancelRecording}
                  onStopToEdit={() => {
                    void voice.stopAndTranscribe().then((res) => {
                      if (res) setRuleText((prev) => composeVoiceAndText(prev, res.text))
                    })
                  }}
                />
                <textarea
                  rows={3}
                  className={fieldCls}
                  value={ruleText}
                  disabled={Boolean(busyKey)}
                  onChange={(e) => setRuleText(e.target.value)}
                  placeholder="Escreva ou grave um áudio — ex.: Nos closes do refrão, manter a luz âmbar lateral…"
                />
                <div className="flex items-center justify-end gap-2">
                  {!voice.isActive ? (
                    <VoiceRecordButton
                      size="labeled"
                      label="Gravar áudio"
                      disabled={Boolean(busyKey)}
                      onClick={() => void voice.startRecording()}
                    />
                  ) : null}
                  <button
                    type="submit"
                    className={btnPrimaryCls}
                    disabled={Boolean(busyKey) || voice.isActive || ruleText.trim().length < 3}
                  >
                    {busyKey === 'custom' ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>Salvar e ativar regra</span>
                  </button>
                </div>
              </form>

              {/* 3. Aprendizados automáticos aguardando aprovação */}
              {candidates.length > 0 && (
                <section className="space-y-2.5 border-t border-border-soft pt-4">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-body-sm font-semibold text-text">
                      Aprendizados captados ({candidates.length})
                    </h3>
                    <span className="text-xs text-caution">Aguardando sua confirmação</span>
                  </div>
                  <div className="space-y-2">
                    {candidates.map((item) => (
                      <article key={item.id} className="rounded-xl bg-card p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="font-semibold text-text">{item.title}</span>
                          <span className="shrink-0 rounded-full bg-elevated px-2 py-0.5 text-muted">
                            {SCOPE_LABELS[item.scope]}
                          </span>
                        </div>
                        <p className="text-xs leading-relaxed text-muted">{item.text}</p>
                        <div className="flex items-center justify-end gap-1.5 pt-1">
                          <button
                            type="button"
                            className={btnSubtleCls}
                            disabled={Boolean(busyKey)}
                            onClick={() => void handleReview(item.id, item.revision, 'dismissed')}
                          >
                            Descartar
                          </button>
                          <button
                            type="button"
                            disabled={Boolean(busyKey)}
                            onClick={() => void handleReview(item.id, item.revision, 'confirmed')}
                            className="inline-flex h-8 items-center gap-1 rounded-lg bg-success/15 px-3 text-xs font-semibold text-success transition-colors hover:bg-success/25 disabled:opacity-45"
                          >
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Confirmar regra</span>
                          </button>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>
              )}

              {/* 4. Regras confirmadas ativas neste show */}
              <section className="space-y-2.5 border-t border-border-soft pt-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-body-sm font-semibold text-text">
                    Regras ativas neste show ({confirmed.length})
                  </h3>
                </div>
                {confirmed.length === 0 ? (
                  <p className="rounded-xl bg-card px-3.5 py-4 text-xs text-muted">
                    Nenhuma regra confirmada para este show ainda. Clique em um dos atalhos anti-erro acima ou escreva sua primeira regra.
                  </p>
                ) : (
                  <div className="divide-y divide-border-soft rounded-xl bg-card">
                    {confirmed.map((item) => (
                      <article key={item.id} className="flex items-start justify-between gap-3 px-3.5 py-3">
                        {item.rejectedImagePath && (
                          <div className="h-11 w-16 shrink-0 overflow-hidden rounded-lg bg-night ring-1 ring-danger/40">
                            {thumbs[item.rejectedImagePath] ? (
                              <img
                                src={thumbs[item.rejectedImagePath]}
                                alt={item.rejectedSceneNumber ? `Exemplo evitado Cena ${item.rejectedSceneNumber}` : 'Exemplo evitado'}
                                className="h-full w-full object-cover"
                              />
                            ) : (
                              <div className="flex h-full items-center justify-center text-xs text-muted-2">
                                {item.rejectedSceneNumber ? `C${item.rejectedSceneNumber}` : 'Ref'}
                              </div>
                            )}
                          </div>
                        )}
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {item.isAntiError && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-caution-subtle px-2 py-0.5 text-xs font-semibold text-caution">
                                Anti-erro
                              </span>
                            )}
                            <span className="rounded-full bg-elevated px-2 py-0.5 text-xs text-muted">
                              {SCOPE_LABELS[item.scope]}
                            </span>
                            <span className="text-xs text-muted-2">{item.category}</span>
                          </div>
                          <p className="text-xs font-semibold text-text">{item.title}</p>
                          <p className="text-xs leading-relaxed text-muted">{item.text}</p>
                        </div>
                        <button
                          type="button"
                          title="Excluir regra"
                          aria-label={`Excluir regra ${item.title}`}
                          disabled={Boolean(busyKey)}
                          onClick={() => void handleReview(item.id, item.revision, 'deleted')}
                          className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-2 transition-colors hover:bg-hover hover:text-danger disabled:opacity-45"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        </button>
                      </article>
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </div>

        {/* Rodapé */}
        <div className="flex items-center justify-between gap-2 border-t border-border-soft px-5 py-3">
          <span className="text-xs text-muted-2 tabular-nums">
            {panel?.enabled
              ? `${panel.confirmedCount} ativa(s) · ${panel.candidateCount} pendente(s)`
              : 'Atlas Neural desativado'}
          </span>
          <button
            type="button"
            onClick={() => {
              onClose()
              onOpenFullNeural()
            }}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-text underline decoration-border-strong underline-offset-4 hover:decoration-text"
          >
            <span>Abrir Cérebro 3D</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </aside>
    </div>
  )
}
