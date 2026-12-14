import type { DirectorInstructionState } from '../../../shared/creativeEngine/directorInstructionTrace'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Circle,
  Clapperboard,
  Eye,
  Film,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  Settings,
  SlidersHorizontal,
  Sparkles,
  Square,
  Undo2,
} from 'lucide-react'
import {
  EDITING_DIRECTOR_PROVIDER_LABELS,
  normalizeEditingDirectorAutonomyMode,
  normalizeEditingDirectorProvider,
  resolveEditingDirectorSelection,
  type EditingDirectorAutonomyMode,
  type EditingDirectorProvider,
  type EditingDirectorReadinessMap,
} from '@shared/agents/claude'
import type { AgentModelInfo } from '@shared/agents/types'
import type { CreativeToolkitSnapshot } from '@shared/creativeEngine/capabilityRegistry'
import {
  summarizeExpansionSessionOperationalState,
  type CinematicExpansionSessionState,
} from '@shared/creativeEngine/cinematicExpansion'
import {
  DEFAULT_PRODUCTION_CREATIVE_FREEDOM,
  type CreativeDirectorSessionSnapshot,
  type DirectorProgressStep,
  type ProductionCreativeFreedomPermissions,
  type SupervisedDirectorSessionState,
} from '@shared/creativeEngine/sessionContracts'
import type { StockMediaSettingsSnapshot } from '@shared/creativeEngine/stockMediaConfig'
import type { EditorTimeline } from '@shared/editor/types'
import {
  buildParametricCompositionHtml,
  inferCreativeExtensionKind,
} from '@shared/creativeEngine/parametricComposition'
import type { AntigravityStatus, ClaudeProviderStatus, CodexStatus } from '@shared/types'
import { getAtlasApi } from '../../lib/api'
import { cn } from '../../lib/utils'
import { CinematicExpansionPanel } from './CinematicExpansionPanel'

const PROVIDER_CARDS: Array<{
  id: EditingDirectorProvider
  shortLabel: string
  vendor: string
}> = [
  { id: 'claude', shortLabel: 'Claude', vendor: 'Anthropic' },
  { id: 'codex', shortLabel: 'Codex', vendor: 'OpenAI' },
  { id: 'antigravity', shortLabel: 'Antigravity', vendor: 'Google' },
  { id: 'manual', shortLabel: 'Local', vendor: 'No computador' },
]

const QC_CRITERION_LABELS: Record<string, string> = {
  musicalFidelity: 'Fidelidade musical',
  artistIdentity: 'Identidade do artista',
  narrativeCoherence: 'Coerência narrativa',
  editingRhythm: 'Ritmo de montagem',
  spatialContinuity: 'Continuidade espacial',
  visualContinuity: 'Continuidade visual',
  originality: 'Originalidade',
  naturalness: 'Naturalidade visual',
  lipSyncIntegrity: 'Integridade do LipSync',
  footageQuality: 'Qualidade das mídias',
  colorGrading: 'Colorização fotográfica',
  legibility: 'Legibilidade tipográfica',
  effectsQuality: 'Qualidade dos efeitos',
  emotionalImpact: 'Impacto emocional',
  absenceOfExcessiveRepetition: 'Ausência de repetição excessiva',
  absenceOfArtifacts: 'Ausência de artefatos',
  technicalIntegrity: 'Integridade técnica',
}

const RUNNING_STAGE_TO_STEP_INDEX: Record<string, number> = {
  queued: 0,
  analyzing_music_and_media: 0,
  developing_direction: 1,
  planning_actions: 1,
  searching_external_media: 2,
  importing_external_media: 2,
  submitting_flow_jobs: 3,
  waiting_flow_jobs: 3,
  downloading_flow_media: 3,
  inspecting_new_media: 3,
  editing_timeline: 4,
  applying_color_and_typography: 4,
  creating_custom_visuals: 4,
  rendering_preview: 5,
  reviewing_rendered_result: 5,
  refining_issues: 5,
}

const INSTRUCTION_STATUS_LABELS: Record<DirectorInstructionState, string> = {
  pending: 'Pendente', planning: 'Planejando', executing: 'Executando',
  waiting_tool: 'Aguardando ferramenta externa', waiting_authorization: 'Aguardando autorização',
  validating: 'Validando', correcting: 'Corrigindo', completed: 'Concluído',
  not_applicable: 'Não aplicável', blocked: 'Bloqueado',
  recoverable_failure: 'Falha recuperável', final_failure: 'Falha definitiva',
}

const LIVE_RUNNING_STEP_DEFINITIONS: Array<{ id: string; label: string }> = [
  { id: 'analyze', label: 'Analisando música, letra e cenas existentes' },
  { id: 'direction', label: 'Desenvolvendo direção artística' },
  { id: 'stock', label: 'Pesquisando filmagens externas licenciadas' },
  { id: 'flow', label: 'Criando novas cenas cinematográficas' },
  { id: 'edit', label: 'Montagem, cor e tipografia do videoclipe' },
  { id: 'review', label: 'Revisão final da edição' },
]

export function buildHumanProgressSteps(
  session: CreativeDirectorSessionSnapshot | null,
  expansion: CinematicExpansionSessionState | null,
  isRunningNow: boolean,
): DirectorProgressStep[] {
  if (session?.progressSteps && session.progressSteps.length > 0 && !isRunningNow) {
    return session.progressSteps
  }

  if (isRunningNow) {
    const activeIndex = session?.operationalStage
      ? (RUNNING_STAGE_TO_STEP_INDEX[session.operationalStage] ?? 0)
      : 0
    const events = Array.isArray(session?.events) ? session.events : []
    const latestDetail = events[events.length - 1]?.message ?? null
    return LIVE_RUNNING_STEP_DEFINITIONS.map((step, index) => ({
      id: step.id,
      label: step.label,
      status: index === activeIndex ? 'active' : 'pending',
      ...(index === activeIndex && latestDetail ? { detail: latestDetail } : {}),
    }))
  }

  if (!session) return []

  const qc = session.qcScorecard
  const qcApproved = Boolean(qc?.approved) && session.finalPreviewReviewed !== false
  const qcDefects = Array.isArray(qc?.defects) ? qc.defects : []
  const hasRealDirectionOutput =
    session.status === 'completed' ||
    Boolean(qc?.realInspectionPerformed) ||
    (typeof qc?.overallScore === 'number' && qc.overallScore > 0)

  if (
    !hasRealDirectionOutput &&
    (session.status === 'failed' || session.status === 'paused' || session.status === 'cancelled')
  ) {
    if (session.status === 'failed') {
      return [
        {
          id: 'failed',
          label: 'Execução interrompida antes da conclusão',
          status: 'failed',
          detail: session.aiProviderError || 'Verifique a conexão da IA e tente novamente.',
        },
      ]
    }
    if (session.status === 'paused') {
      return [
        {
          id: 'paused',
          label: 'Execução pausada antes da conclusão',
          status: 'warning',
          detail: 'Clique em Retomar para continuar de onde parou.',
        },
      ]
    }
    return [
      {
        id: 'cancelled',
        label: 'Execução cancelada pelo usuário',
        status: 'warning',
        detail: 'O projeto e as mídias anteriores foram preservados.',
      },
    ]
  }

  const expSummary = summarizeExpansionSessionOperationalState(
    expansion ?? session.cinematicExpansionSession ?? null,
  )
  const stockCount = Array.isArray(session.stockProvenance) ? session.stockProvenance.length : 0
  const customCompositionsCount = Array.isArray(session.customCompositions)
    ? session.customCompositions.length
    : 0
  const observedMediaCount = session.continuity?.realMediaInspectedCount ?? 0
  const edited = session.timelineChanged ?? Boolean(session.agenticTimelineAuthored || session.improvementsApplied?.length)
  const stockQueried = (session.stockActivity?.queriesExecuted?.length ?? 0) > 0
  const hasFlowPlan = expSummary.plannedCount > 0
  const flowImported = expSummary.importedCount
  const flowApproved = expSummary.approvedCount
  const flowGenerating = expSummary.generatingInFlowCount
  const flowAwaiting = expSummary.awaitingGenerationCount + expSummary.inInspectionCount + expSummary.replanningCount
  const flowFailedOrBlocked = expSummary.failedCount + expSummary.blockedPolicyCount
  const flowDoneCount = Math.max(flowImported, flowApproved)

  let flowStep: DirectorProgressStep
  if (!hasFlowPlan) {
    flowStep = {
      id: 'flow',
      label: 'Cenas adicionais no Google Flow',
      status: 'skipped',
      detail: session.authorizedPermissions?.allowFlowExpansion
        ? 'Nenhuma cena extra necessária'
        : 'Não ativado nas permissões',
    }
  } else if (expSummary.phase === 'paused') {
    flowStep = {
      id: 'flow',
      label: `Criando novas cenas cinematográficas — ${flowDoneCount} de ${expSummary.plannedCount}`,
      status: 'warning',
      detail: 'Pausado pelo usuário',
    }
  } else if (expSummary.phase === 'cancelled') {
    flowStep = {
      id: 'flow',
      label: `Cenas cinematográficas — ${flowDoneCount} de ${expSummary.plannedCount} incorporadas`,
      status: 'warning',
      detail: 'Cancelado preservando projeto',
    }
  } else if (flowGenerating > 0) {
    flowStep = {
      id: 'flow',
      label: `Criando novas cenas cinematográficas — ${flowDoneCount} de ${expSummary.plannedCount}`,
      status: 'active',
      detail: `${flowGenerating} gerando no Flow · ${flowAwaiting} na fila`,
    }
  } else if (flowAwaiting > 0) {
    flowStep = {
      id: 'flow',
      label: `Criando novas cenas cinematográficas — ${flowDoneCount} de ${expSummary.plannedCount}`,
      status: expSummary.phase === 'phase_a_planning' ? 'warning' : 'active',
      detail:
        expSummary.phase === 'phase_a_planning'
          ? `${flowAwaiting} planejada(s) aguardando confirmação`
          : `${flowAwaiting} aguardando fila do Flow`,
    }
  } else if (flowDoneCount > 0) {
    flowStep = {
      id: 'flow',
      label: `Novas cenas cinematográficas — ${flowDoneCount} de ${expSummary.plannedCount} prontas`,
      status: flowFailedOrBlocked > 0 ? 'warning' : 'done',
      detail:
        flowImported > 0
          ? `${flowImported} incorporada(s) na timeline`
          : 'Aprovadas e prontas para sincronizar',
    }
  } else {
    flowStep = {
      id: 'flow',
      label: `Novas cenas cinematográficas — 0 de ${expSummary.plannedCount}`,
      status: 'warning',
      detail: expSummary.shortfallReason || 'Nenhuma cena aprovada nesta tentativa',
    }
  }

  return [
    {
      id: 'analyze',
      label: 'Análise de música e materiais',
      status: observedMediaCount > 0 ? 'done' : 'warning',
      detail: observedMediaCount > 0 ? `${observedMediaCount} mídia(s) com inspeção visual` : 'Sem inspeção visual registrada',
    },
    {
      id: 'direction',
      label: 'Direção artística desenvolvida',
      status: 'done',
      detail: session.brief?.visualLanguage ?? '',
    },
    {
      id: 'stock',
      label:
        stockCount > 0
          ? `Filmagens externas importadas (${stockCount})`
          : stockQueried
            ? 'Filmagens externas pesquisadas'
            : 'Filmagens externas',
      status: stockCount > 0 ? 'done' : 'skipped',
      detail:
        stockCount > 0
          ? (() => {
              const used = session.stockActivity?.usedInTimelineCount
              const validated = session.stockActivity?.validatedCount
              if (typeof used === 'number' && typeof validated === 'number') {
                return `${validated} validada(s) · ${used} aplicada(s) na timeline`
              }
              return 'Licenças verificadas e harmonizadas na timeline'
            })()
          : stockQueried
            ? 'Nenhum arquivo externo precisou ser adicionado'
            : 'Edição focada nas mídias da produção',
    },
    flowStep,
    {
      id: 'edit',
      label: 'Montagem da timeline',
      status: edited ? 'done' : 'warning',
      detail:
        customCompositionsCount > 0
          ? `${customCompositionsCount} composição(ões) original(is) incluída(s)`
          : edited ? 'Alteração editorial registrada' : 'Nenhuma alteração editorial registrada',
    },
    {
      id: 'review',
      label: qcApproved ? 'Revisão final concluída' : 'Revisão final com ressalvas',
      status: qcApproved ? 'done' : 'warning',
      detail: qcApproved
        ? 'Pronto para pré-visualizar e exportar'
        : session.finalPreviewReviewed === false
          ? 'A revisão final da timeline ainda precisa de uma prévia inspecionada.'
          : qcDefects[0]?.message ?? 'Verifique os detalhes técnicos',
    },
  ]
}

export interface AiDirectorLibraryPanelProps {
  projectId: string
  timeline: EditorTimeline
  upgradeableImagesCount: number
  busy: boolean
  canUndo: boolean
  selectedProvider: EditingDirectorProvider
  aiStudioRunId?: string | null
  initialAutonomyMode?: EditingDirectorAutonomyMode | null
  initialCreativeSession?: CreativeDirectorSessionSnapshot | null
  initialToolkitSnapshot?: CreativeToolkitSnapshot | null
  onProviderChange: (provider: EditingDirectorProvider) => void
  onUpgradeFramesNow: () => void
  onApplyTimeline: (timeline: EditorTimeline, summary: string) => void
  onUndo: () => void
  onOpenSettings: () => void
  onToast: (message: string, tone?: 'default' | 'success' | 'error') => void
}

export function AiDirectorLibraryPanel({
  projectId,
  timeline,
  upgradeableImagesCount,
  busy,
  canUndo,
  selectedProvider,
  aiStudioRunId = null,
  initialAutonomyMode = null,
  initialCreativeSession = null,
  initialToolkitSnapshot = null,
  onProviderChange,
  onUpgradeFramesNow,
  onApplyTimeline,
  onUndo,
  onOpenSettings,
  onToast,
}: AiDirectorLibraryPanelProps) {
  const api = getAtlasApi()
  const [claudeStatus, setClaudeStatus] = useState<ClaudeProviderStatus | null>(null)
  const [codexStatus, setCodexStatus] = useState<CodexStatus | null>(null)
  const [agyStatus, setAgyStatus] = useState<AntigravityStatus | null>(null)
  const [modelsByProvider, setModelsByProvider] = useState<{
    claude: AgentModelInfo[]
    codex: AgentModelInfo[]
    antigravity: AgentModelInfo[]
  }>({ claude: [], codex: [], antigravity: [] })
  const [selectedModel, setSelectedModel] = useState<string>('')
  const [autonomyMode, setAutonomyMode] = useState<EditingDirectorAutonomyMode>(() => {
    if (initialAutonomyMode) {
      const normalized = normalizeEditingDirectorAutonomyMode(
        initialAutonomyMode,
        'autonomous_direction',
      )
      return normalized === 'manual' ? 'assisted' : normalized
    }
    return 'autonomous_direction'
  })
  const [instruction, setInstruction] = useState<string>(() => {
    if (initialCreativeSession?.userPrompt) return initialCreativeSession.userPrompt
    try {
      return window.sessionStorage.getItem(`atlas-director-prompt:${projectId}`) ?? ''
    } catch {
      return ''
    }
  })
  const [promptExpanded, setPromptExpanded] = useState(false)
  const [panelCollapsed, setPanelCollapsed] = useState(false)
  const [runningOpenEngine, setRunningOpenEngine] = useState(false)
  const [refreshingProviders, setRefreshingProviders] = useState(false)
  const [pendingApplyTimeline, setPendingApplyTimeline] = useState<EditorTimeline | null>(null)
  const [openSession, setOpenSession] = useState<CreativeDirectorSessionSnapshot | null>(initialCreativeSession)
  const [expansionSession, setExpansionSession] = useState<CinematicExpansionSessionState | null>(
    initialCreativeSession?.cinematicExpansionSession ?? null,
  )
  const [toolkitSnapshot, setToolkitSnapshot] = useState<CreativeToolkitSnapshot | null>(initialToolkitSnapshot)
  const [stockSnapshot, setStockSnapshot] = useState<StockMediaSettingsSnapshot | null>(null)
  const [creativeFreedom, setCreativeFreedom] = useState<ProductionCreativeFreedomPermissions>({
    ...DEFAULT_PRODUCTION_CREATIVE_FREEDOM,
  })
  const [controllingExpansion, setControllingExpansion] = useState(false)
  const [controllingDirectorSession, setControllingDirectorSession] = useState(false)
  const [supervisedSession, setSupervisedSession] = useState<SupervisedDirectorSessionState | null>(null)
  const [lastError, setLastError] = useState<string | null>(null)
  // Conversational Engine: histórico persistente de conversa por projeto (carregado do processo principal).
  const [conversation, setConversation] = useState<import('@shared/editor/editorConversation').EditorConversation | null>(null)
  // Interface de chat agêntico: rolagem automática do histórico e modo de turno (consulta × edição).
  const conversationScrollRef = useRef<HTMLDivElement | null>(null)
  const [turnModeOverride, setTurnModeOverride] = useState<'consult' | 'execute' | null>(null)

  const loadConversation = useCallback(async () => {
    if (!projectId || typeof api.editor?.getEditorConversation !== 'function') return
    try {
      const conv = await api.editor.getEditorConversation(projectId)
      setConversation(conv)
    } catch {
      /* banco indisponível: conversa opcional */
    }
  }, [api, projectId])

  useEffect(() => {
    void loadConversation()
  }, [loadConversation])

  // Rolagem automática do histórico quando chegam novas mensagens (interface de chat).
  useEffect(() => {
    const el = conversationScrollRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [conversation?.messages.length, runningOpenEngine])

  const handleClearConversation = useCallback(async () => {
    if (!projectId || typeof api.editor?.clearEditorConversation !== 'function') return
    try {
      const conv = await api.editor.clearEditorConversation(projectId)
      setConversation(conv)
      onToast('Conversa reiniciada. O histórico desta produção foi limpo.', 'default')
    } catch {
      onToast('Não foi possível reiniciar a conversa.', 'error')
    }
  }, [api, onToast, projectId])

  // Audiovisual Review Engine: analisa/revisa a edição a partir do chat (técnica por trás dos
  // panos; resposta natural com sugestões e comparação antes×depois).
  const [reviewingTimeline, setReviewingTimeline] = useState(false)
  const handleReviewTimeline = useCallback(async () => {
    if (!projectId || reviewingTimeline || !instruction.trim()) return
    setReviewingTimeline(true)
    try {
      const wantsCorrection = /\b(corrija|corrij|conserte|ajuste|refaça|refaca|remova|aplique|mude)\b/i.test(instruction)
      const res = await api.editor.reviewTimelineFromChat({
        projectId,
        userText: instruction,
        applyCorrections: wantsCorrection,
      })
      if (res.ok) {
        onToast(
          res.suggestions.length > 0
            ? res.suggestions.join(' ')
            : 'Revisão concluída — nenhuma sugestão automática para este pedido.',
          'success',
        )
        setInstruction('')
      } else {
        onToast(res.error || 'Não foi possível revisar a edição.', 'error')
      }
      void loadConversation()
    } catch (error) {
      onToast(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setReviewingTimeline(false)
    }
  }, [api, instruction, loadConversation, onToast, projectId, reviewingTimeline])

  // Creative Extension Engine: cria recurso audiovisual original (animação/título/tipografia/
  // composição/efeito/transição/abertura/encerramento/créditos) a partir do texto do chat.
  const [creatingCreativeExtension, setCreatingCreativeExtension] = useState(false)
  const handleCreateCreativeExtension = useCallback(async () => {
    if (!projectId || creatingCreativeExtension || !instruction.trim()) return
    setCreatingCreativeExtension(true)
    try {
      const kind = inferCreativeExtensionKind(instruction)
      const res = await api.editor.createCreativeExtension({
        editorProjectId: projectId,
        request: {
          kind,
          title: instruction.trim().slice(0, 120),
          htmlSource: buildParametricCompositionHtml(instruction, kind),
          parameters: { origem: 'chat', pedido: instruction.trim().slice(0, 400) },
          saveAsReusableRecipe: true,
          placeOnTimeline: null,
        },
      })
      if (res.ok) {
        onToast(
          `Recurso original criado: ${kind} (${res.compositionId} v${res.version}). Receita reutilizável: ${res.recipeId ?? '—'}.`,
          'success',
        )
        setInstruction('')
      } else {
        onToast(res.error || 'Não foi possível criar o recurso.', 'error')
      }
      void loadConversation()
    } catch (error) {
      onToast(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setCreatingCreativeExtension(false)
    }
  }, [api, creatingCreativeExtension, instruction, loadConversation, onToast, projectId])

  const handleInstructionChange = useCallback(
    (nextVal: string) => {
      setInstruction(nextVal)
      try {
        window.sessionStorage.setItem(`atlas-director-prompt:${projectId}`, nextVal)
      } catch {
        /* ignore */
      }
    },
    [projectId],
  )

  // Interface de chat agêntico: Enter envia, Shift+Enter quebra linha.
  const handlePromptKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
        e.preventDefault()
        const submit = (window as unknown as { __atlasDirectorSubmit?: () => void }).__atlasDirectorSubmit
        if (submit) submit()
      }
    },
    [],
  )

  const loadProviderStates = useCallback(async () => {
    setRefreshingProviders(true)
    try {
      const [cl, cx, ag, settings, caps] = await Promise.all([
        api.claude.status().catch(() => null),
        api.codex.status().catch(() => null),
        api.antigravity.status().catch(() => null),
        api.settings.get().catch(() => null),
        api.agents.getCapabilities().catch(() => null),
      ])
      if (cl) setClaudeStatus(cl)
      if (cx) setCodexStatus(cx)
      if (ag) setAgyStatus(ag)
      if (cl?.authState === 'initializing' && api.claude?.healthCheck) {
        void api.claude.healthCheck().then((fresh) => { if (fresh) setClaudeStatus(fresh) }).catch(() => undefined)
      }
      if (cx?.authState === 'initializing' && api.codex?.healthCheck) {
        void api.codex.healthCheck().then((fresh) => { if (fresh) setCodexStatus(fresh) }).catch(() => undefined)
      }
      if (ag?.authState === 'initializing' && api.antigravity?.healthCheck) {
        void api.antigravity.healthCheck().then((fresh) => { if (fresh) setAgyStatus(fresh) }).catch(() => undefined)
      }
      if (initialAutonomyMode === 'assisted') {
        setAutonomyMode('assisted')
      }
      if (caps) {
        setModelsByProvider({
          claude: caps.claude?.models ?? [],
          codex: caps.codex?.models ?? [],
          antigravity: caps.antigravity?.models ?? [],
        })
      }
    } finally {
      setRefreshingProviders(false)
    }
  }, [api, initialAutonomyMode])

  useEffect(() => {
    void loadProviderStates()
    const offClaude = api.claude.onAuthStateChanged((status) => setClaudeStatus(status))
    const offCodex = api.codex.onAuthStateChanged((status) => setCodexStatus(status))
    const offAgy = api.antigravity.onAuthStateChanged((status) => setAgyStatus(status))
    if (api.editor?.getCreativeToolkit) {
      void api.editor
        .getCreativeToolkit()
        .then((snap) => {
          if (snap) setToolkitSnapshot(snap)
        })
        .catch(() => undefined)
    }
    if (api.editor?.getSupervisedDirectorSession && projectId) {
      void api.editor
        .getSupervisedDirectorSession(projectId)
        .then((sup) => {
          if (!sup) return
          setSupervisedSession(sup)
          setRunningOpenEngine(sup.status === 'running')
          if (sup.snapshot) {
            setOpenSession(sup.snapshot)
            if (sup.snapshot.userPrompt) {
              setInstruction((prev) => (prev.trim() ? prev : sup.snapshot?.userPrompt ?? ''))
            }
            if (sup.snapshot.cinematicExpansionSession) {
              setExpansionSession(sup.snapshot.cinematicExpansionSession)
            }
          }
          if (sup.status === 'failed' && sup.error) {
            setLastError(sup.error)
          }
        })
        .catch(() => undefined)
    }
    const offDirectorSession = api.editor?.onDirectorSessionChanged
      ? api.editor.onDirectorSessionChanged((sup) => {
          if (sup.projectId !== projectId) return
          setSupervisedSession(sup)
          setRunningOpenEngine(sup.status === 'running')
          if (sup.snapshot) {
            setOpenSession(sup.snapshot)
            if (sup.snapshot.cinematicExpansionSession) {
              setExpansionSession(sup.snapshot.cinematicExpansionSession)
            }
            if (sup.snapshot.toolkitSnapshot?.tools?.length) {
              setToolkitSnapshot(sup.snapshot.toolkitSnapshot)
            }
          }
          if (sup.status === 'failed' && sup.error) {
            setLastError(sup.error)
          } else if (sup.status === 'running') {
            setLastError(null)
          } else if (sup.status === 'completed' && sup.snapshot) {
            setLastError(null)
            if (!sup.appliedToProject && sup.snapshot.finalTimeline) {
              setPendingApplyTimeline(sup.snapshot.finalTimeline)
              onToast('Edição pronta para revisão. Clique em "Aplicar na timeline".', 'success')
            } else if (sup.appliedToProject) {
              onToast('Edição cinematográfica concluída e aplicada na timeline.', 'success')
            }
          }
        })
      : null
    if (api.editor?.getCreativeSession && projectId) {
      void api.editor
        .getCreativeSession(projectId)
        .then((sess) => {
          if (sess) {
            setOpenSession((prev) => prev ?? sess)
            if (sess.userPrompt) {
              setInstruction((prev) => (prev.trim() ? prev : sess.userPrompt ?? ''))
            }
            if (sess.cinematicExpansionSession) {
              setExpansionSession(sess.cinematicExpansionSession)
            }
            if (sess.status === 'failed' && sess.aiProviderError) {
              setLastError((prev) => prev ?? sess.aiProviderError ?? null)
            }
          }
        })
        .catch(() => undefined)
    }
    if (api.editor?.getCinematicExpansionSession && projectId) {
      void api.editor
        .getCinematicExpansionSession(projectId)
        .then((exp) => {
          if (exp) setExpansionSession(exp)
        })
        .catch(() => undefined)
    }
    if (api.editor?.getCreativeFreedom && projectId) {
      void api.editor
        .getCreativeFreedom(projectId)
        .then((perms) => {
          if (perms) setCreativeFreedom(perms)
        })
        .catch(() => undefined)
    }
    if (api.stockMedia?.getSnapshot) {
      void api.stockMedia
        .getSnapshot()
        .then((snap) => {
          if (snap) setStockSnapshot(snap)
        })
        .catch(() => undefined)
    }
    return () => {
      // R09: desmontar o painel ou navegar fora do Editor apenas remove ouvintes — jamais cancela a sessão ativa!
      offDirectorSession?.()
      offClaude()
      offCodex()
      offAgy()
    }
  }, [api, loadProviderStates, onToast, projectId])

  useEffect(() => {
    setSelectedModel('')
  }, [selectedProvider])

  const isExpansionPolling =
    expansionSession != null &&
    expansionSession.phase !== 'completed' &&
    expansionSession.phase !== 'cancelled' &&
    expansionSession.phase !== 'paused' &&
    expansionSession.phase !== 'failed' &&
    expansionSession.phase !== 'phase_a_planning'

  useEffect(() => {
    if (!projectId || !api.editor?.getCinematicExpansionSession || !isExpansionPolling) return
    const timer = window.setInterval(() => {
      void api.editor
        .getCinematicExpansionSession(projectId)
        .then((fresh) => {
          if (fresh) setExpansionSession(fresh)
        })
        .catch(() => undefined)
    }, 3500)
    return () => window.clearInterval(timer)
  }, [api, isExpansionPolling, projectId])

  const handleChangeCreativeFreedom = useCallback(
    (next: ProductionCreativeFreedomPermissions) => {
      setCreativeFreedom(next)
      if (projectId && api.editor?.updateCreativeFreedom) {
        void api.editor
          .updateCreativeFreedom(projectId, next)
          .then((persisted) => {
            if (persisted) setCreativeFreedom(persisted)
          })
          .catch(() => undefined)
      }
    },
    [api, projectId],
  )

  const handleControlExpansion = useCallback(
    async (sessionId: string, action: 'pause' | 'resume' | 'cancel' | 'reconcile') => {
      if (!api.editor?.controlCinematicExpansion || controllingExpansion) return
      setControllingExpansion(true)
      try {
        const res = await api.editor.controlCinematicExpansion({ sessionId, action })
        if (res.session) setExpansionSession(res.session)
        if (!res.ok) {
          onToast(res.error || 'Não foi possível atualizar as cenas no Flow.', 'error')
        } else if (action === 'pause') {
          onToast('Geração de novas cenas pausada com segurança.', 'default')
        } else if (action === 'cancel') {
          onToast('Geração cancelada preservando o projeto e mídias prontas.', 'default')
        } else if (action === 'reconcile') {
          onToast('Novas cenas sincronizadas com a timeline.', 'success')
        }
      } finally {
        setControllingExpansion(false)
      }
    },
    [api, controllingExpansion, onToast],
  )

  const readiness: EditingDirectorReadinessMap = useMemo(
    () => ({
      claude: {
        ready: Boolean(claudeStatus?.connected && claudeStatus?.authenticated !== false),
        detail:
          claudeStatus?.activeModality === 'claude_cli' && claudeStatus.cliAuth.subscriptionType
            ? `CLI (${claudeStatus.cliAuth.subscriptionType})`
            : claudeStatus?.activeModality === 'anthropic_api'
              ? 'Anthropic API'
              : claudeStatus?.diagnosticError || claudeStatus?.message || 'Não conectado',
      },
      codex: {
        ready: Boolean(codexStatus?.connected && codexStatus?.authenticated !== false),
        detail: codexStatus?.message || 'Não conectado',
      },
      antigravity: {
        ready: Boolean(agyStatus?.connected && agyStatus?.authenticated !== false),
        detail: agyStatus?.message || 'Não conectado',
      },
    }),
    [agyStatus, claudeStatus, codexStatus],
  )

  const resolvedSelection = useMemo(
    () =>
      resolveEditingDirectorSelection({
        selectedProvider,
        autonomyMode: selectedProvider === 'manual' ? 'manual' : autonomyMode,
        readiness,
      }),
    [autonomyMode, readiness, selectedProvider],
  )

  const activeProviderModels = useMemo(() => {
    if (selectedProvider === 'manual') return []
    return modelsByProvider[selectedProvider] ?? []
  }, [modelsByProvider, selectedProvider])

  const handleSelectProvider = useCallback(
    (next: EditingDirectorProvider) => {
      const normalized = normalizeEditingDirectorProvider(next, 'manual')
      onProviderChange(normalized)
      void api.settings
        .update({ defaultEditingDirectorProvider: normalized })
        .catch(() => undefined)
      if (aiStudioRunId && api.aiStudio?.updateRunSettings) {
        void api.aiStudio
          .updateRunSettings({ runId: aiStudioRunId, editingDirectorProvider: normalized })
          .catch(() => undefined)
      }
    },
    [aiStudioRunId, api, onProviderChange],
  )

  const handleSelectAutonomy = useCallback(
    (mode: EditingDirectorAutonomyMode) => {
      setAutonomyMode(mode)
      void api.settings
        .update({ defaultEditingDirectorAutonomyMode: mode })
        .catch(() => undefined)
      if (aiStudioRunId && api.aiStudio?.updateRunSettings) {
        void api.aiStudio
          .updateRunSettings({ runId: aiStudioRunId, editingDirectorAutonomyMode: mode })
          .catch(() => undefined)
      }
    },
    [aiStudioRunId, api],
  )

  const handleControlDirectorSession = useCallback(
    async (action: 'pause' | 'resume' | 'cancel') => {
      if (!projectId || controllingDirectorSession) return
      setControllingDirectorSession(true)
      try {
        if (action === 'pause' && api.editor?.pauseDirectorSession) {
          const res = await api.editor.pauseDirectorSession(projectId)
          if (res.session) setSupervisedSession(res.session)
          setRunningOpenEngine(false)
          onToast(res.ok ? 'Sessão do Diretor IA pausada preservando edições já gravadas.' : (res.error || 'Não foi possível pausar.'), res.ok ? 'default' : 'error')
        } else if (action === 'resume' && api.editor?.resumeDirectorSession) {
          const res = await api.editor.resumeDirectorSession(projectId)
          if (res.session) {
            setSupervisedSession(res.session)
            setRunningOpenEngine(res.session.status === 'running')
          }
          onToast(res.ok ? 'Sessão do Diretor IA retomada em segundo plano.' : (res.error || 'Não foi possível retomar.'), res.ok ? 'success' : 'error')
        } else if (action === 'cancel' && api.editor?.cancelDirectorSession) {
          const res = await api.editor.cancelDirectorSession(projectId)
          if (res.session) setSupervisedSession(res.session)
          setRunningOpenEngine(false)
          onToast(res.ok ? 'Sessão do Diretor IA cancelada com segurança.' : (res.error || 'Não foi possível cancelar.'), res.ok ? 'default' : 'error')
        }
      } finally {
        setControllingDirectorSession(false)
      }
    },
    [api, controllingDirectorSession, onToast, projectId],
  )

  const handleRunDirector = useCallback(async () => {
    if (runningOpenEngine || busy) return
    if (!resolvedSelection.ready) {
      onToast(resolvedSelection.reason, 'error')
      return
    }
    const applyNow = autonomyMode !== 'assisted'
    const sharedPermissions = {
      allowWebResearch: creativeFreedom.allowWebResearch,
      allowStockFootageSearch: creativeFreedom.allowExternalStockMedia,
      allowStockDownload: creativeFreedom.allowExternalStockMedia || creativeFreedom.allowPersonalLibrary,
      allowPersonalLibrary: creativeFreedom.allowPersonalLibrary,
      allowCreativeCodeLab: creativeFreedom.allowLocalCustomCompositions,
      allowHyperFramesRender: creativeFreedom.allowLocalCustomCompositions,
      allowFlowNewImages:
        creativeFreedom.allowFlowNewImages ?? creativeFreedom.allowFlowComplementaryScenes,
      allowFlowExpansion: creativeFreedom.allowFlowComplementaryScenes,
      allowComfyExpansion: creativeFreedom.allowComfyAdditionalTakes,
      brollExpansionQuantityMode: creativeFreedom.brollExpansionQuantityMode ?? 'intelligent',
      brollExpansionCustomCount: creativeFreedom.brollExpansionCustomCount ?? null,
      autonomousFullPostProduction: applyNow,
    }

    // R09 / G7: inicia sessão supervisionada no processo principal (continua ativa ao sair do Editor)
    if (api.editor?.startOpenCreativeDirectorSession) {
      setLastError(null)
      setPendingApplyTimeline(null)
      try {
        const startRes = await api.editor.startOpenCreativeDirectorSession({
          projectId,
          timeline,
          provider: selectedProvider,
          autonomyMode: selectedProvider === 'manual' ? 'manual' : autonomyMode,
          instruction,
          model: selectedModel.trim() || null,
          applyImmediately: applyNow,
          permissions: sharedPermissions,
        })
        if (startRes.session) {
          setSupervisedSession(startRes.session)
          setRunningOpenEngine(startRes.session.status === 'running')
          if (startRes.session.snapshot) {
            setOpenSession(startRes.session.snapshot)
          }
        }
        if (!startRes.ok) {
          if (startRes.errorCode === 'EDITOR_SESSION_ALREADY_ACTIVE' && startRes.session) {
            onToast('Já há uma sessão IA editando este projeto — acompanhando progresso.', 'default')
            return
          }
          const msg = startRes.error || 'Não foi possível iniciar a direção cinematográfica.'
          setLastError(msg)
          onToast(msg, 'error')
          return
        }
        onToast('Direção IA iniciada. Você pode navegar livremente pelo Atlas enquanto a edição prossegue.', 'default')
        return
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error)
        setLastError(msg)
        onToast(`Falha ao iniciar direção cinematográfica: ${msg}`, 'error')
        return
      }
    }

    if (!api.editor?.runOpenCreativeDirector) {
      onToast('Atlas AI Director indisponível neste ambiente.', 'error')
      return
    }
    setRunningOpenEngine(true)
    setLastError(null)
    setPendingApplyTimeline(null)
    try {
      const res = await api.editor.runOpenCreativeDirector({
        projectId,
        timeline,
        provider: selectedProvider,
        autonomyMode: selectedProvider === 'manual' ? 'manual' : autonomyMode,
        instruction,
        model: selectedModel.trim() || null,
        applyImmediately: applyNow,
        permissions: sharedPermissions,
      })
      if (!res.ok || !res.session) {
        const msg = res.error || 'Não foi possível concluir a direção cinematográfica.'
        setLastError(msg)
        onToast(msg, 'error')
        return
      }
      setOpenSession(res.session)
      if (res.session.cinematicExpansionSession) {
        setExpansionSession(res.session.cinematicExpansionSession)
      }
      setToolkitSnapshot(res.session.toolkitSnapshot)
      if (applyNow) {
        onApplyTimeline(
          res.session.finalTimeline,
          `Atlas AI Director: ${res.session.brief.visualLanguage}`,
        )
        onToast('Edição cinematográfica aplicada na timeline.', 'success')
      } else {
        setPendingApplyTimeline(res.session.finalTimeline)
        onToast('Edição pronta para revisão. Clique em "Aplicar na timeline".', 'success')
      }
      void loadConversation()
      setInstruction('')
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      setLastError(msg)
      onToast(`Falha na direção cinematográfica: ${msg}`, 'error')
      void loadConversation()
    } finally {
      setRunningOpenEngine(false)
    }
  }, [
    api,
    autonomyMode,
    busy,
    creativeFreedom,
    instruction,
    loadConversation,
    onApplyTimeline,
    onToast,
    projectId,
    resolvedSelection.ready,
    resolvedSelection.reason,
    runningOpenEngine,
    selectedModel,
    selectedProvider,
    timeline,
  ])

  const selectedProviderShortName =
    PROVIDER_CARDS.find((c) => c.id === selectedProvider)?.shortLabel ?? 'IA'

  const primaryButtonLabel =
    selectedProvider === 'manual'
      ? 'Aplicar edição local'
      : `Editar videoclipe com ${selectedProviderShortName}`

  // Interface de chat agêntico: registro do submit para o envio por Enter (teclado).
  useEffect(() => {
    const w = window as unknown as { __atlasDirectorSubmit?: () => void }
    w.__atlasDirectorSubmit = () => {
      if (!runningOpenEngine && !busy && resolvedSelection.ready && instruction.trim()) {
        void handleRunDirector()
      }
    }
    return () => {
      delete w.__atlasDirectorSubmit
    }
  }, [runningOpenEngine, busy, resolvedSelection.ready, instruction, handleRunDirector])

  // Integração Criativa com Flow: pedido de criação visual pelo chat (plan-only nesta etapa).
  const [requestingFlowVisuals, setRequestingFlowVisuals] = useState(false)
  const handleGenerateFlowVisuals = useCallback(async () => {
    if (!projectId || requestingFlowVisuals || !instruction.trim()) return
    setRequestingFlowVisuals(true)
    try {
      const res = await api.editor.generateVisualsFromChat({ projectId, userText: instruction })
      if (res.ok) {
        onToast(
          `Criação visual solicitada ao Flow: ${res.plannedCount} cena(s) planejada(s)${res.planOnly ? ' (planejamento; sem crédito nesta etapa)' : ''}.`,
          'success',
        )
        setInstruction('')
      } else {
        onToast(res.error || 'Não foi possível solicitar a criação visual.', 'error')
      }
      void loadConversation()
    } catch (error) {
      onToast(error instanceof Error ? error.message : String(error), 'error')
    } finally {
      setRequestingFlowVisuals(false)
    }
  }, [api, instruction, loadConversation, onToast, projectId, requestingFlowVisuals])

  const activeToolkit = openSession?.toolkitSnapshot ?? toolkitSnapshot
  const activeToolkitTools = Array.isArray(activeToolkit?.tools) ? activeToolkit.tools : []
  const activeToolkitMcps = Array.isArray(activeToolkit?.mcps) ? activeToolkit.mcps : []
  const isCleanAutonomousUi = openSession?.autonomousModeCleanUi || autonomyMode !== 'assisted'
  const progressSteps = useMemo(
    () => buildHumanProgressSteps(openSession, expansionSession, runningOpenEngine),
    [expansionSession, openSession, runningOpenEngine],
  )
  const activeExpansionSummary = useMemo(
    () => summarizeExpansionSessionOperationalState(expansionSession ?? openSession?.cinematicExpansionSession ?? null),
    [expansionSession, openSession?.cinematicExpansionSession],
  )
  const activeExpSession = expansionSession ?? openSession?.cinematicExpansionSession ?? null
  const isFlowActive =
    activeExpSession != null &&
    activeExpSession.phase !== 'completed' &&
    activeExpSession.phase !== 'cancelled' &&
    activeExpSession.phase !== 'failed'
  const hasRetryableOrRecoverableFlow =
    activeExpSession != null &&
    (activeExpansionSummary.failedCount > 0 ||
      activeExpansionSummary.pausedCount > 0 ||
      (activeExpSession.phase === 'cancelled' &&
        activeExpansionSummary.plannedCount > 0 &&
        activeExpansionSummary.importedCount < activeExpansionSummary.plannedCount))
  const supervisedEvents = Array.isArray(supervisedSession?.events) ? supervisedSession.events : []
  const openSessionQc = openSession?.qcScorecard
  const openSessionHasQcMetrics = Boolean(
    openSession &&
      (openSession.status === 'completed' ||
        openSessionQc?.realInspectionPerformed ||
        (typeof openSessionQc?.overallScore === 'number' && openSessionQc.overallScore > 0)),
  )
  const openSessionQcCriteriaEntries = (
    openSessionQc?.criteria && typeof openSessionQc.criteria === 'object'
      ? Object.entries(openSessionQc.criteria)
      : []
  ) as Array<[string, number]>
  const openSessionAttachedImagesCount = Array.isArray(openSession?.mediaPackage?.attachedImagePaths)
    ? openSession.mediaPackage.attachedImagePaths.length
    : 0
  const openSessionComparedVariants = Array.isArray(openSession?.montageExperiment?.comparedVariants)
    ? openSession.montageExperiment.comparedVariants
    : []
  const openSessionCustomCompositions = Array.isArray(openSession?.customCompositions)
    ? openSession.customCompositions
    : []
  const openSessionResearchReferences = Array.isArray(openSession?.researchReferences)
    ? openSession.researchReferences
    : []
  const openSessionStockProvenance = Array.isArray(openSession?.stockProvenance)
    ? openSession.stockProvenance
    : []
  const openSessionExpansionJobs = useMemo(() => {
    if (activeExpSession && activeExpSession.requests.length > 0) {
      return activeExpSession.requests.map((r) => ({
        jobId: r.expansionId,
        provider: 'google_flow' as const,
        artisticRationale: `${r.sceneId} [${r.category}]: ${r.artisticPurpose}`,
        status: r.status,
      }))
    }
    return Array.isArray(openSession?.expansionJobs) ? openSession.expansionJobs : []
  }, [activeExpSession, openSession?.expansionJobs])
  const openSessionSelfHealingEvents = Array.isArray(openSession?.selfHealingEvents)
    ? openSession.selfHealingEvents
    : []
  const openSessionInvokedToolsCount = Array.isArray(openSession?.mcpTelemetry?.invokedTools)
    ? openSession.mcpTelemetry.invokedTools.length
    : 0

  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar" data-testid="editor-ai-director-panel">
      {/* Cabeçalho limpo Atlas Noir */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border-soft px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Clapperboard className="h-4 w-4 shrink-0 text-muted" />
            <h2 className="truncate text-sm font-semibold tracking-tight text-text">
              ATLAS AI DIRECTOR
            </h2>
          </div>
          <p className="mt-0.5 text-xs text-muted">Direção cinematográfica inteligente</p>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label="Atualizar disponibilidade das IAs"
            title="Atualizar status das IAs"
            disabled={refreshingProviders}
            onClick={() => void loadProviderStates()}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-text disabled:opacity-40"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', refreshingProviders && 'animate-spin')} />
          </button>
          <button
            type="button"
            aria-label={panelCollapsed ? 'Expandir painel do diretor' : 'Recolher painel do diretor'}
            title={panelCollapsed ? 'Expandir painel' : 'Recolher painel'}
            onClick={() => setPanelCollapsed((prev) => !prev)}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-text"
          >
            {panelCollapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
          </button>
        </div>
      </header>

      {panelCollapsed ? (
        <div className="flex items-center justify-between gap-2 px-4 py-3 text-xs text-muted">
          <span className="truncate">
            {runningOpenEngine
              ? `Dirigindo com ${selectedProviderShortName}…`
              : isFlowActive
                ? `Criando cenas no Flow (${activeExpansionSummary.importedCount} de ${activeExpansionSummary.plannedCount})`
                : `Pronto · ${selectedProviderShortName}`}
          </span>
          <button
            type="button"
            onClick={() => setPanelCollapsed(false)}
            className="shrink-0 font-semibold text-accent hover:underline"
          >
            Expandir
          </button>
        </div>
      ) : (
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4">
          {/* Aviso discreto apenas quando houver imagens provisórias prontas para virar vídeo */}
          {upgradeableImagesCount > 0 ? (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-border-soft bg-card px-3 py-2.5">
              <div className="flex min-w-0 items-center gap-2 text-xs text-text">
                <Film className="h-4 w-4 shrink-0 text-muted" />
                <span className="truncate tabular-nums">
                  {upgradeableImagesCount} cena(s) já têm vídeo pronto
                </span>
              </div>
              <button
                type="button"
                data-testid="editor-upgrade-frames-now"
                disabled={busy || runningOpenEngine}
                onClick={onUpgradeFramesNow}
                className="shrink-0 rounded-lg bg-elevated px-2.5 py-1.5 text-xs font-semibold text-text transition-colors hover:bg-hover disabled:opacity-45"
              >
                Trocar agora
              </button>
            </div>
          ) : null}

          {/* 1. Escolha sua IA */}
          <section className="space-y-2.5" aria-labelledby="atlas-director-choose-ai">
            <div className="flex items-center justify-between gap-2">
              <span
                id="atlas-director-choose-ai"
                className="text-xs font-semibold text-muted"
              >
                Escolha sua IA
              </span>
              <button
                type="button"
                onClick={onOpenSettings}
                className="inline-flex items-center gap-1 text-xs font-medium text-muted transition-colors hover:text-text"
              >
                <Settings className="h-3.5 w-3.5" />
                Configurar
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="Escolha sua IA">
              {PROVIDER_CARDS.map((card) => {
                const active = selectedProvider === card.id
                const isLocal = card.id === 'manual'
                const isReady = card.id === 'manual' ? true : readiness[card.id].ready
                const statusLabel = isLocal
                  ? 'Local'
                  : isReady
                    ? card.id === 'claude' && claudeStatus?.activeModality === 'claude_cli'
                      ? 'CLI'
                      : 'Pronto'
                    : 'Offline'

                return (
                  <button
                    key={card.id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    data-testid={`editor-ai-provider-${card.id}`}
                    onClick={() => handleSelectProvider(card.id)}
                    className={cn(
                      'flex min-w-0 flex-col items-start gap-1 rounded-lg border px-2.5 py-2 text-left transition-colors',
                      active
                        ? 'border-accent/70 bg-accent-subtle/50 text-text'
                        : 'border-border-soft bg-card text-text hover:border-border hover:bg-hover/40',
                    )}
                  >
                    <div className="flex w-full min-w-0 items-center justify-between gap-1.5">
                      <span className="truncate text-[13px] font-semibold text-text">
                        {card.shortLabel}
                      </span>
                      <span
                        title={statusLabel}
                        className={cn(
                          'h-2 w-2 shrink-0 rounded-full',
                          isLocal ? 'bg-muted' : isReady ? 'bg-success' : 'bg-caution',
                        )}
                      />
                    </div>
                    <span className="w-full truncate text-xs text-muted">{card.vendor}</span>
                    <span
                      className={cn(
                        'text-[11px] font-medium leading-none',
                        isLocal ? 'text-muted-2' : isReady ? 'text-success' : 'text-caution',
                      )}
                    >
                      {statusLabel}
                    </span>
                  </button>
                )
              })}
            </div>

            {selectedProvider === 'manual' ? (
              <p className="text-xs leading-relaxed text-muted">
                Modo local executa ajustes técnicos no computador, sem direção criativa por IA externa.
              </p>
            ) : null}

            {!resolvedSelection.ready ? (
              <div
                data-testid="editor-ai-provider-offline-warning"
                className="space-y-2 rounded-xl border border-warning/35 bg-warning-subtle/50 p-3 text-xs text-text"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                  <div className="space-y-1">
                    <p className="font-semibold">
                      {EDITING_DIRECTOR_PROVIDER_LABELS[selectedProvider]} indisponível
                    </p>
                    <p className="leading-relaxed text-muted">{resolvedSelection.reason}</p>
                    <p className="text-muted">
                      O Atlas nunca troca de IA silenciosamente.
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 pl-6">
                  {(['claude', 'codex', 'antigravity'] as const)
                    .filter((p) => p !== selectedProvider && readiness[p].ready)
                    .map((alt) => (
                      <button
                        key={alt}
                        type="button"
                        onClick={() => handleSelectProvider(alt)}
                        className="rounded-lg border border-border-strong bg-elevated px-2.5 py-1 text-xs font-semibold text-text hover:bg-hover"
                      >
                        Usar {alt === 'antigravity' ? 'Antigravity' : alt === 'codex' ? 'Codex' : 'Claude'}
                      </button>
                    ))}
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="rounded-lg border border-border-strong bg-elevated px-2.5 py-1 text-xs font-semibold text-text hover:bg-hover"
                  >
                    Abrir Configurações
                  </button>
                </div>
              </div>
            ) : null}
          </section>

          {/* 2. Campo único e protagonista de prompt */}
          <section className="space-y-2" aria-labelledby="atlas-director-prompt-label">
            <div className="flex items-center justify-between gap-2">
              <label
                id="atlas-director-prompt-label"
                htmlFor="atlas-director-prompt-textarea"
                className="text-xs font-semibold text-muted"
              >
                Como deseja editar seu videoclipe?
              </label>
              <button
                type="button"
                onClick={() => setPromptExpanded((prev) => !prev)}
                className="inline-flex items-center gap-1 text-xs font-medium text-muted transition-colors hover:text-text"
              >
                {promptExpanded ? (
                  <>
                    <Minimize2 className="h-3.5 w-3.5" />
                    Reduzir
                  </>
                ) : (
                  <>
                    <Maximize2 className="h-3.5 w-3.5" />
                    Expandir
                  </>
                )}
              </button>
            </div>

            <textarea
              id="atlas-director-prompt-textarea"
              value={instruction}
              onChange={(e) => handleInstructionChange(e.target.value)}
              onKeyDown={handlePromptKeyDown}
              data-testid="editor-ai-instruction-input"
              placeholder="Converse naturalmente: peça uma opinião, descreva a direção desejada, corrija decisões anteriores… Enter envia · Shift+Enter quebra linha."
              className={cn(
                'w-full resize-y rounded-xl border border-border bg-input px-3.5 py-3 text-sm leading-relaxed text-text outline-none transition-colors placeholder:text-muted-2 focus:border-accent',
                promptExpanded ? 'min-h-[260px]' : 'min-h-[144px]',
              )}
            />
            {conversation && conversation.messages.length > 0 ? (
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-muted">
                  Conversa: {conversation.messages.length} mensagem(ns) neste projeto · último provedor:{' '}
                  {conversation.lastProvider ?? '—'}
                </p>
                <button
                  type="button"
                  data-testid="editor-clear-conversation"
                  onClick={() => void handleClearConversation()}
                  className="rounded-lg border border-border px-2.5 py-1 text-xs text-muted transition-colors hover:border-danger hover:text-danger"
                >
                  Reiniciar conversa
                </button>
              </div>
            ) : null}
          </section>

          {/* 3. Controles de envio do chat agêntico */}
          <section className="space-y-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                data-testid="editor-run-open-creative-director"
                disabled={runningOpenEngine || busy || !resolvedSelection.ready}
                onClick={() => void handleRunDirector()}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-accent px-4 py-3 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:cursor-default disabled:opacity-45"
              >
                {runningOpenEngine ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Dirigindo com {selectedProviderShortName}…
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4" />
                    {primaryButtonLabel}
                  </>
                )}
              </button>
              {(runningOpenEngine || supervisedSession) ? (
                <button
                  type="button"
                  data-testid="editor-director-stop-btn"
                  disabled={controllingDirectorSession}
                  onClick={() => void handleControlDirectorSession('cancel')}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-danger/50 bg-danger-subtle px-3 py-3 text-sm font-semibold text-danger transition-colors hover:brightness-110 disabled:opacity-45"
                  title="Cancelar a sessão atual com segurança"
                >
                  <Square className="h-3.5 w-3.5" />
                  Cancelar
                </button>
              ) : null}
              {instruction.trim() ? (
                <button
                  type="button"
                  data-testid="editor-generate-flow-visuals"
                  disabled={requestingFlowVisuals || runningOpenEngine}
                  onClick={() => void handleGenerateFlowVisuals()}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-border bg-elevated px-3 py-3 text-sm font-semibold text-text transition-colors hover:bg-hover disabled:opacity-45"
                  title="Criar novas cenas/B-rolls no Google Flow a partir deste pedido (planejamento nesta etapa)"
                >
                  {requestingFlowVisuals ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Film className="h-3.5 w-3.5" />
                  )}
                  Criar no Flow
                </button>
              ) : null}
              {instruction.trim() ? (
                <button
                  type="button"
                  data-testid="editor-review-timeline"
                  disabled={reviewingTimeline || runningOpenEngine}
                  onClick={() => void handleReviewTimeline()}
                  className="flex items-center justify-center gap-1.5 rounded-xl border border-border bg-elevated px-3 py-3 text-sm font-semibold text-text transition-colors hover:bg-hover disabled:opacity-45"
                  title="Revisar a edição: análise técnica real, sugestões naturais e correção reversível quando autorizada"
                >
                  {reviewingTimeline ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Eye className="h-3.5 w-3.5" />
                  )}
                  Revisar
                </button>
              ) : null}
            </div>

            <p className="text-xs leading-relaxed text-muted">
              Edição não destrutiva · preserva áudio master, sincronismo labial e clipes travados.
            </p>
          </section>

          {/* Erro honesto e acionável se a execução falhar */}
          {lastError ? (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-danger/40 bg-danger-subtle/50 p-3 text-xs text-text"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-danger" />
              <p className="leading-relaxed">{lastError}</p>
            </div>
          ) : null}

          {/* 3b. Conversa persistente do projeto (estilo chat): histórico real entre turnos e provedores */}
          {conversation && conversation.messages.length > 0 ? (
            <section
              data-testid="editor-conversation-history"
              className="space-y-2"
            >
              <div
                ref={conversationScrollRef}
                className="max-h-64 space-y-2 overflow-y-auto rounded-2xl border border-border-soft bg-elevated/50 p-3"
              >
              <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                Conversa desta produção
              </p>
              {conversation.messages.slice(-30).map((msg) => (
                <div
                  key={msg.id}
                  data-testid={`editor-conversation-msg-${msg.role}`}
                  className={cn(
                    'rounded-xl px-3 py-2 text-xs leading-relaxed',
                    msg.role === 'user'
                      ? 'ml-6 bg-accent-subtle/60 text-text'
                      : 'mr-6 bg-card text-text',
                  )}
                >
                  <p className="mb-0.5 text-[10px] font-medium uppercase tracking-wide text-muted">
                    {msg.role === 'user' ? 'Você' : `Atlas AI Director${msg.provider ? ` · ${msg.provider}` : ''}`}
                    {msg.mode === 'consult' ? ' · consulta' : ''}
                  </p>
                  <p className="whitespace-pre-wrap">{msg.text || (msg.error ? '' : '—')}</p>
                  {msg.error ? <p className="mt-1 text-danger">Erro: {msg.error}</p> : null}
                  {msg.executionSummary ? (
                    <p className="mt-1 text-[10px] text-muted">{msg.executionSummary}</p>
                  ) : null}
                </div>
              ))}
              </div>
            </section>
          ) : null}

          {/* 4. Acompanhamento limpo em linguagem humana */}
          {(runningOpenEngine || openSession || supervisedSession) ? (
            <section
              data-testid="editor-open-creative-director-area"
              className="space-y-3 rounded-2xl border border-border-soft bg-card p-4"
            >
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-text">
                    {runningOpenEngine
                      ? 'Edição em andamento'
                      : supervisedSession?.status === 'paused' || openSession?.status === 'paused'
                        ? 'Edição pausada'
                        : supervisedSession?.status === 'cancelled' || openSession?.status === 'cancelled'
                          ? 'Edição cancelada'
                          : supervisedSession?.status === 'failed' || openSession?.status === 'failed'
                            ? 'Edição interrompida por erro'
                            : isFlowActive
                              ? 'Finalizando novas cenas'
                              : 'Edição concluída'}
                  </p>
                  {openSession || supervisedSession ? (
                    <p className="text-xs text-muted">
                      Direção por{' '}
                      {EDITING_DIRECTOR_PROVIDER_LABELS[
                        supervisedSession?.providerUsed ?? openSession?.providerUsed ?? selectedProvider
                      ] ?? 'IA'}
                      {runningOpenEngine ? ' · continua ativa ao sair desta tela' : ''}
                    </p>
                  ) : null}
                </div>
                {isCleanAutonomousUi && openSession ? (
                  <span
                    data-testid="editor-clean-autonomous-badge"
                    className="shrink-0 rounded-full bg-elevated px-2.5 py-1 text-xs font-medium text-muted"
                  >
                    Fluxo contínuo
                  </span>
                ) : null}
              </div>

              {supervisedSession &&
              (supervisedSession.status === 'running' ||
                supervisedSession.status === 'paused' ||
                (supervisedSession.status === 'failed' && Boolean(supervisedSession.externalSessionId))) ? (
                <div
                  data-testid="editor-director-session-controls"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border-soft bg-elevated/70 px-3 py-2"
                >
                  <span className="truncate text-xs text-muted">
                    {supervisedEvents[supervisedEvents.length - 1]?.message ??
                      (supervisedSession.status === 'running'
                        ? 'Sessão supervisionada ativa no processo principal.'
                        : supervisedSession.status === 'failed'
                          ? 'Sessão interrompida com contexto preservado — pronto para retomar.'
                          : 'Sessão pausada — pronta para retomar.')}
                  </span>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {supervisedSession.status === 'running' ? (
                      <button
                        type="button"
                        data-testid="editor-director-pause-btn"
                        disabled={controllingDirectorSession}
                        onClick={() => void handleControlDirectorSession('pause')}
                        className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1 text-xs font-medium text-text hover:bg-hover disabled:opacity-45"
                      >
                        <Pause className="h-3 w-3" />
                        Pausar
                      </button>
                    ) : (
                      <button
                        type="button"
                        data-testid="editor-director-resume-btn"
                        disabled={controllingDirectorSession}
                        onClick={() => void handleControlDirectorSession('resume')}
                        className="inline-flex items-center gap-1 rounded-lg bg-accent px-2.5 py-1 text-xs font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-45"
                      >
                        <Play className="h-3 w-3" />
                        {supervisedSession.status === 'failed' ? 'Retomar de onde parou' : 'Retomar'}
                      </button>
                    )}
                    {supervisedSession.status !== 'failed' ? (
                      <button
                        type="button"
                        data-testid="editor-director-cancel-btn"
                        disabled={controllingDirectorSession}
                        onClick={() => void handleControlDirectorSession('cancel')}
                        className="inline-flex items-center gap-1 rounded-lg bg-danger-subtle px-2.5 py-1 text-xs font-medium text-danger hover:brightness-110 disabled:opacity-45"
                      >
                        <Square className="h-3 w-3" />
                        Cancelar
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              <ul className="space-y-2.5" aria-label="Progresso da edição">
                {progressSteps.map((step) => (
                  <li key={step.id} className="flex items-start gap-2.5">
                    {step.status === 'done' ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" />
                    ) : step.status === 'active' ? (
                      <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-accent" />
                    ) : step.status === 'warning' || step.status === 'failed' ? (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
                    ) : (
                      <Circle className="mt-0.5 h-4 w-4 shrink-0 text-border-strong" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p
                        className={cn(
                          'text-xs font-medium tabular-nums',
                          step.status === 'skipped' || step.status === 'pending'
                            ? 'text-muted'
                            : 'text-text',
                        )}
                      >
                        {step.label}
                      </p>
                      {step.detail ? (
                        <p className="mt-0.5 truncate text-xs text-muted">{step.detail}</p>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ul>

              {openSession?.instructions?.length ? (
                <details className="border-t border-border-soft pt-3">
                  <summary className="cursor-pointer text-xs font-medium text-text">
                    Requisitos do briefing ({openSession.instructions.filter((item) => item.state === 'completed').length} de {openSession.instructions.length} concluídos)
                  </summary>
                  <ul className="mt-2 max-h-72 space-y-2 overflow-auto text-xs" aria-label="Requisitos do briefing">
                    {openSession.instructions.map((item) => (
                      <li key={item.id} className="space-y-1 border-b border-border-soft pb-2">
                        <p className="font-medium text-text">Linha {item.sourceLine} · {INSTRUCTION_STATUS_LABELS[item.state]}</p>
                        <blockquote className="whitespace-pre-wrap break-words text-text">{item.original}</blockquote>
                        {[item.interpretation, item.result, item.validation, item.limitation].filter(Boolean).map((value, index) => (
                          <p key={index} className="break-words text-muted">{value}</p>
                        ))}
                        {item.dependencies.length > 0 ? <p className="text-muted">Depende de {item.dependencies.join(', ')}</p> : null}
                        {item.evidence.map((receipt) => (
                          <p key={receipt.requestId} className="break-all text-muted">
                            {receipt.toolName} · {receipt.status === 'ok' ? 'Sucesso' : 'Falha'} · {receipt.requestId}
                          </p>
                        ))}
                      </li>
                    ))}
                  </ul>
                </details>
              ) : null}

              {/* Controles limpos de sessão Flow quando ativa ou com falhas/pausas recuperáveis */}
              {activeExpSession && (isFlowActive || hasRetryableOrRecoverableFlow) ? (
                <div className="flex flex-wrap items-center gap-2 border-t border-border-soft pt-3">
                  {activeExpSession.phase === 'paused' ||
                  activeExpSession.phase === 'phase_a_planning' ||
                  (!isFlowActive && hasRetryableOrRecoverableFlow) ? (
                    <button
                      type="button"
                      disabled={controllingExpansion}
                      onClick={() => void handleControlExpansion(activeExpSession.sessionId, 'resume')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-45"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {activeExpSession.phase === 'phase_a_planning'
                        ? 'Iniciar expansão'
                        : activeExpSession.phase === 'cancelled'
                          ? 'Reativar cenas'
                          : !isFlowActive
                            ? 'Retomar / Recuperar'
                            : 'Retomar'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={controllingExpansion}
                      onClick={() => void handleControlExpansion(activeExpSession.sessionId, 'pause')}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-text hover:bg-hover disabled:opacity-45"
                    >
                      <Pause className="h-3.5 w-3.5" />
                      Pausar
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={controllingExpansion}
                    onClick={() => void handleControlExpansion(activeExpSession.sessionId, 'reconcile')}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-elevated px-3 py-1.5 text-xs font-medium text-text hover:bg-hover disabled:opacity-45"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Sincronizar
                  </button>
                  {isFlowActive ? (
                    <button
                      type="button"
                      disabled={controllingExpansion}
                      onClick={() => void handleControlExpansion(activeExpSession.sessionId, 'cancel')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-danger-subtle px-3 py-1.5 text-xs font-medium text-danger hover:brightness-110 disabled:opacity-45"
                    >
                      <Square className="h-3.5 w-3.5" />
                      Cancelar
                    </button>
                  ) : null}
                </div>
              ) : null}

              {/* Aplicar revisão (apenas se "Revisar plano antes" estiver ativo) ou Desfazer */}
              {pendingApplyTimeline ? (
                <div className="flex items-center gap-2 border-t border-border-soft pt-3">
                  <button
                    type="button"
                    data-testid="editor-ai-apply-plan"
                    onClick={() => {
                      onApplyTimeline(
                        pendingApplyTimeline,
                        `Atlas AI Director: ${openSession?.brief?.visualLanguage ?? 'Edição aplicada'}`,
                      )
                      setPendingApplyTimeline(null)
                    }}
                    className="flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-accent px-3 py-2 text-xs font-semibold text-on-accent hover:bg-accent-hover"
                  >
                    <Check className="h-3.5 w-3.5" />
                    Aplicar na timeline
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingApplyTimeline(null)}
                    className="rounded-xl border border-border bg-elevated px-3 py-2 text-xs font-medium text-muted hover:text-text"
                  >
                    Descartar
                  </button>
                </div>
              ) : openSession && canUndo ? (
                <button
                  type="button"
                  onClick={onUndo}
                  className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-border-soft bg-elevated px-3 py-2 text-xs font-medium text-text transition-colors hover:bg-hover"
                >
                  <Undo2 className="h-3.5 w-3.5" />
                  Desfazer edição (Ctrl+Z)
                </button>
              ) : null}

              {/* Detalhes técnicos recolhidos por padrão */}
              {openSession ? (
                <details
                  data-testid="editor-technical-details-drawer"
                  className="border-t border-border-soft pt-3"
                >
                  <summary className="cursor-pointer text-xs font-medium text-muted hover:text-text">
                    Ver detalhes técnicos
                  </summary>

                  <div className="mt-3 space-y-3 text-xs text-muted">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-elevated px-3 py-2">
                      <span className="text-text">
                        Modelo: {openSession.canonicalModelUsed || openSession.modelUsed || openSession.providerUsed}
                      </span>
                      <span
                        data-testid="editor-qc-17-badge"
                        className={cn(
                          'rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums',
                          openSessionHasQcMetrics
                            ? openSessionQc?.approved
                              ? 'bg-accent-subtle text-accent'
                              : 'bg-warning-subtle text-warning'
                            : 'bg-card text-muted',
                        )}
                      >
                        {openSessionHasQcMetrics
                          ? `QC 17: ${openSessionQc?.overallScore ?? 0}/100 · ${openSessionQc?.approved ? 'Aprovado' : 'Ajustar'}`
                          : 'QC 17: Pendente'}
                      </span>
                    </div>

                    {openSession.mcpTelemetry ? (
                      <div className="rounded-xl bg-elevated px-3 py-2">
                        <p className="font-semibold text-text">
                          Ferramentas MCP: {openSession.mcpTelemetry.attached ? 'Conectadas' : 'Modo estruturado'}
                        </p>
                        <p className="mt-0.5 tabular-nums text-muted">
                          {openSession.mcpTelemetry.exposedToolsCount ?? 0} disponíveis ·{' '}
                          {openSessionInvokedToolsCount} chamada(s) executada(s)
                        </p>
                      </div>
                    ) : null}

                    <div className="space-y-1 rounded-xl bg-elevated px-3 py-2">
                      <p className="font-semibold text-text">
                        {openSession.brief?.visualLanguage || 'Direção cinematográfica em preparação'}
                      </p>
                      {openSession.brief?.emotionalIntent ? (
                        <p className="leading-relaxed text-muted">{openSession.brief.emotionalIntent}</p>
                      ) : null}
                      <p className="text-muted">
                        Look: {openSession.brief?.photographicTreatment?.baseColorGrade?.lookName ?? 'Natural'} · Prévia:{' '}
                        {openSessionAttachedImagesCount} frame(s)
                      </p>
                    </div>

                    {openSessionComparedVariants.length > 0 ? (
                      <div className="space-y-1">
                        <p className="font-semibold text-text">
                          Laboratório de Montagem ({openSessionComparedVariants.length} variantes)
                        </p>
                        {openSessionComparedVariants.map((variant) => {
                          const isWinner = variant.variantId === openSession.montageExperiment?.winnerVariantId
                          return (
                            <div
                              key={variant.variantId}
                              className="flex items-center justify-between gap-2 rounded-lg bg-elevated px-2.5 py-1.5"
                            >
                              <span className={cn('truncate', isWinner ? 'font-semibold text-text' : 'text-muted')}>
                                {variant.label}
                              </span>
                              <span className="shrink-0 tabular-nums text-muted">
                                {variant.weightedScore}/100
                              </span>
                            </div>
                          )
                        })}
                      </div>
                    ) : null}

                    {openSessionCustomCompositions.length > 0 ? (
                      <div className="space-y-1">
                        <p className="font-semibold text-text">
                          Composições personalizadas ({openSessionCustomCompositions.length})
                        </p>
                        {openSessionCustomCompositions.map((comp) => (
                          <div key={comp.recipeId} className="rounded-lg bg-elevated px-2.5 py-1.5 text-text">
                            {comp.name} · {comp.format}
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {openSessionResearchReferences.length > 0 ? (
                      <div className="space-y-1">
                        <p className="font-semibold text-text">Referências pesquisadas</p>
                        {openSessionResearchReferences.slice(0, 4).map((ref) => (
                          <p key={ref.id} className="leading-relaxed">
                            {ref.title} — {ref.authorialAdaptation}
                          </p>
                        ))}
                      </div>
                    ) : null}

                    {openSessionStockProvenance.length > 0 ? (
                      <div className="space-y-1">
                        <p className="font-semibold text-text">
                          Filmagens externas e licenças ({openSessionStockProvenance.length})
                        </p>
                        {openSessionStockProvenance.map((st) => (
                          <p key={st.provenanceId} className="leading-relaxed">
                            [{st.origin}] {st.author} — {st.license}
                            {st.attributionRequired ? ' (atribuição obrigatória)' : ''}
                          </p>
                        ))}
                      </div>
                    ) : null}

                    {openSessionExpansionJobs.length > 0 ? (
                      <div className="space-y-1">
                        <p className="font-semibold text-text">
                          Gerações Flow / ComfyUI ({openSessionExpansionJobs.length})
                        </p>
                        {openSessionExpansionJobs.map((job) => (
                          <p key={job.jobId} className="leading-relaxed">
                            [{job.provider}] {job.artisticRationale} — {job.status}
                          </p>
                        ))}
                      </div>
                    ) : null}

                    {openSessionSelfHealingEvents.length > 0 ? (
                      <div className="space-y-1">
                        <p className="font-semibold text-text">Recuperação automática</p>
                        {openSessionSelfHealingEvents.map((ev, idx) => (
                          <p key={`heal-${idx}`} className="leading-relaxed text-warning">
                            [{ev.step}] {ev.recoveryAction}
                          </p>
                        ))}
                      </div>
                    ) : null}

                    {openSessionHasQcMetrics && openSessionQcCriteriaEntries.length > 0 ? (
                      <div className="space-y-1">
                        <p className="font-semibold text-text">Critérios QC 17</p>
                        {openSessionQcCriteriaEntries.map(([key, score]) => (
                          <div key={key} className="flex items-center justify-between gap-2">
                            <span className="truncate">{QC_CRITERION_LABELS[key] ?? key}</span>
                            <span className="shrink-0 tabular-nums">{score}/100</span>
                          </div>
                        ))}
                      </div>
                    ) : null}

                    {activeToolkit ? (
                      <div className="space-y-1">
                        <p className="font-semibold text-text">
                          Toolkit ({activeToolkitTools.length} ferramentas · {activeToolkitMcps.length} MCP)
                        </p>
                        {activeToolkitTools.slice(0, 6).map((tool) => (
                          <div key={tool.id} className="flex items-center justify-between gap-2">
                            <span className="truncate">{tool.name}</span>
                            <span className="shrink-0">{tool.available ? 'Ativa' : 'Opcional'}</span>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>
                </details>
              ) : null}
            </section>
          ) : null}

          {/* 5. Permissões e configurações avançadas (recolhido por padrão) */}
          <details
            data-testid="editor-advanced-settings-drawer"
            className="rounded-2xl border border-border-soft bg-card/70"
          >
            <summary className="flex cursor-pointer items-center justify-between gap-2 px-4 py-3 text-xs font-semibold text-muted transition-colors hover:text-text">
              <span className="inline-flex items-center gap-2">
                <SlidersHorizontal className="h-3.5 w-3.5 text-muted" />
                Permissões e configurações avançadas
              </span>
            </summary>

            <div className="space-y-4 border-t border-border-soft px-4 pb-4 pt-3">
              {/* Modo de aplicação */}
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-muted">Modo de execução</span>
                <div className="grid grid-cols-2 gap-1.5 rounded-xl border border-border-soft bg-input p-1">
                  <button
                    type="button"
                    onClick={() => handleSelectAutonomy('autonomous_direction')}
                    className={cn(
                      'rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors',
                      autonomyMode !== 'assisted'
                        ? 'bg-accent-subtle text-accent'
                        : 'text-muted hover:text-text',
                    )}
                  >
                    Aplicar direto
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSelectAutonomy('assisted')}
                    className={cn(
                      'rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors',
                      autonomyMode === 'assisted'
                        ? 'bg-accent-subtle text-accent'
                        : 'text-muted hover:text-text',
                    )}
                  >
                    Revisar plano antes
                  </button>
                </div>
              </div>

              {/* Modelo opcional */}
              {selectedProvider !== 'manual' && activeProviderModels.length > 0 ? (
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-muted">Modelo (opcional)</span>
                  <select
                    value={selectedModel}
                    onChange={(e) => setSelectedModel(e.target.value)}
                    data-testid="editor-ai-model-select"
                    className="w-full rounded-xl border border-border bg-input px-3 py-2 text-xs text-text outline-none focus:border-accent"
                  >
                    <option value="">Padrão configurado em Configurações</option>
                    {activeProviderModels.map((model) => (
                      <option key={model.id} value={model.id}>
                        {model.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}

              {/* Permissões de expansão cinematográfica e custos */}
              <CinematicExpansionPanel
                permissions={creativeFreedom}
                onChangePermissions={handleChangeCreativeFreedom}
                session={expansionSession}
                busy={busy || runningOpenEngine || controllingExpansion}
                onPauseSession={(sid) => void handleControlExpansion(sid, 'pause')}
                onResumeSession={(sid) => void handleControlExpansion(sid, 'resume')}
                onCancelSession={(sid) => void handleControlExpansion(sid, 'cancel')}
                onReconcileSession={(sid) => void handleControlExpansion(sid, 'reconcile')}
              />

              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-xl border border-border-soft bg-input px-3 py-2 text-xs text-text">
                <span>Pesquisa cinematográfica web (somente leitura)</span>
                <input
                  type="checkbox"
                  checked={creativeFreedom.allowWebResearch}
                  onChange={(e) =>
                    handleChangeCreativeFreedom({ ...creativeFreedom, allowWebResearch: e.target.checked })
                  }
                  className="h-4 w-4 accent-accent"
                />
              </label>

              {stockSnapshot ? (
                <div
                  data-testid="editor-stock-sources-pill"
                  className="flex items-center justify-between gap-2 rounded-xl border border-border-soft bg-input px-3 py-2 text-xs text-muted"
                >
                  <span className="truncate">
                    Bancos:{' '}
                    {[
                      stockSnapshot.pexels.configured ? 'Pexels' : null,
                      stockSnapshot.pixabay.configured ? 'Pixabay' : null,
                      stockSnapshot.wikimediaCommons.enabled ? 'Wikimedia' : null,
                      stockSnapshot.personalLibraries.length > 0
                        ? `Acervo (${stockSnapshot.personalLibraries.length})`
                        : null,
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Configurar em Ajustes'}
                  </span>
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="shrink-0 font-semibold text-accent hover:underline"
                  >
                    Configurar
                  </button>
                </div>
              ) : null}
            </div>
          </details>
        </div>
      )}
    </div>
  )
}
