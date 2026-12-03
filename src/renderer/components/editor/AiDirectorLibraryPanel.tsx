import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  BookOpen,
  Bot,
  Check,
  CheckCircle2,
  Clapperboard,
  Compass,
  Film,
  FlaskConical,
  Image as ImageIcon,
  Layers,
  Loader2,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Undo2,
  Wand2,
  Wrench,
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
import type { CinematicExpansionSessionState } from '@shared/creativeEngine/cinematicExpansion'
import {
  DEFAULT_PRODUCTION_CREATIVE_FREEDOM,
  type CreativeDirectorSessionSnapshot,
  type ProductionCreativeFreedomPermissions,
} from '@shared/creativeEngine/sessionContracts'
import type { StockMediaSettingsSnapshot } from '@shared/creativeEngine/stockMediaConfig'
import { CinematicExpansionPanel } from './CinematicExpansionPanel'
import {
  EDITOR_AI_PRESETS,
  summarizeAppliedAiOperations,
  type EditorAiDirectorOperation,
  type EditorAiDirectorResult,
  type EditorAiPresetId,
} from '@shared/editor/aiDirector'
import type { EditorTimeline } from '@shared/editor/types'
import type { AntigravityStatus, ClaudeProviderStatus, CodexStatus } from '@shared/types'
import { getAtlasApi } from '../../lib/api'
import { cn } from '../../lib/utils'

const PROVIDER_CARDS: Array<{
  id: EditingDirectorProvider
  shortLabel: string
  vendor: string
  description: string
}> = [
  {
    id: 'claude',
    shortLabel: 'Claude',
    vendor: 'Anthropic',
    description: 'Direção cinematográfica, ritmo e estética editorial',
  },
  {
    id: 'codex',
    shortLabel: 'Codex',
    vendor: 'OpenAI',
    description: 'Edição técnica estruturada e precisão de cortes',
  },
  {
    id: 'antigravity',
    shortLabel: 'Antigravity',
    vendor: 'Google',
    description: 'Edição rápida com schema JSON estruturado',
  },
  {
    id: 'manual',
    shortLabel: 'Local',
    vendor: 'Sem IA externa',
    description: 'Troca vídeos e aplica presets localmente (0 créditos)',
  },
]

const QC_CRITERION_LABELS: Record<string, string> = {
  musicalFidelity: 'Fidelidade musical',
  artistIdentity: 'Identidade do artista',
  narrativeCoherence: 'Coerência narrativa',
  editingRhythm: 'Ritmo de montagem',
  spatialContinuity: 'Continuidade espacial',
  visualContinuity: 'Continuidade visual',
  originality: 'Originalidade',
  naturalness: 'Naturalidade dos efeitos',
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

function formatSec(sec: number): string {
  const s = Math.max(0, Math.round(sec * 10) / 10)
  const m = Math.floor(s / 60)
  const rem = (s - m * 60).toFixed(1).padStart(4, '0')
  return m > 0 ? `${m}:${rem}` : `${rem}s`
}

function describeOperation(op: EditorAiDirectorOperation): string {
  switch (op.type) {
    case 'upgrade_images_to_videos':
      return 'Trocar imagens provisórias (Frame Real) pelos vídeos reais'
    case 'clear_ai_decorations':
      return `Limpar camadas decorativas (${op.target === 'all' ? 'efeitos e textos' : op.target})`
    case 'set_global_effect':
      return op.remove ? `Remover efeito global "${op.effectId}"` : `Look global "${op.effectId}"`
    case 'add_effect_span':
      return `Bloco de efeito "${op.effectId}" (${formatSec(op.start)} · ${op.duration.toFixed(1)}s)`
    case 'set_transition':
      return op.transitionId
        ? `Transição "${op.transitionId}" (${op.duration ? `${op.duration.toFixed(2)}s` : 'padrão'})`
        : 'Definir corte seco (remover transição)'
    case 'set_fades':
      return `Ajustar fade (${op.fadeIn != null ? `in ${op.fadeIn}s` : ''}${op.fadeIn != null && op.fadeOut != null ? ' · ' : ''}${op.fadeOut != null ? `out ${op.fadeOut}s` : ''})`
    case 'set_clip_animation':
      return op.animationId
        ? `Animação (${op.kind}): "${op.animationId}"`
        : `Limpar animação (${op.kind})`
    case 'set_clip_effect':
      return op.remove ? `Remover efeito "${op.effectId}" do clipe` : `Efeito "${op.effectId}" no clipe`
    case 'set_clip_visual':
      return `Enquadramento${op.scale ? ` (zoom ${Math.round(op.scale * 100)}%)` : ''}${op.fit ? ` · ${op.fit}` : ''}`
    case 'split_and_punch_clip':
      return `Corte multicâmera em ${formatSec(op.splitAtSec)} (punch-in ${Math.round((op.rightScale ?? 1.12) * 100)}%)`
    case 'add_motion_title':
      return `Título AtlasMotion "${op.templateId}": "${op.title}" (${formatSec(op.start)})`
    case 'add_text_overlay':
      return `Tipografia "${op.templateId}": "${op.title}" (${formatSec(op.start)})`
    case 'update_text_clip':
      return `Atualizar texto "${op.title ?? op.subtitle ?? ''}"`
    case 'add_opening_title':
      return `Título de abertura "${op.title}"`
  }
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
  const [preset, setPreset] = useState<EditorAiPresetId>('auto_polish')
  const [instruction, setInstruction] = useState<string>('')
  const [running, setRunning] = useState(false)
  const [runningOpenEngine, setRunningOpenEngine] = useState(false)
  const [refreshingProviders, setRefreshingProviders] = useState(false)
  const [lastResult, setLastResult] = useState<EditorAiDirectorResult | null>(null)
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
      if (!initialAutonomyMode && settings?.defaultEditingDirectorAutonomyMode) {
        const mode = normalizeEditingDirectorAutonomyMode(
          settings.defaultEditingDirectorAutonomyMode,
          'autonomous_direction',
        )
        setAutonomyMode(mode === 'manual' ? 'assisted' : mode)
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
    if (api.editor?.getCreativeSession && projectId) {
      void api.editor
        .getCreativeSession(projectId)
        .then((sess) => {
          if (sess) {
            setOpenSession(sess)
            if (sess.cinematicExpansionSession) {
              setExpansionSession(sess.cinematicExpansionSession)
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
      offClaude()
      offCodex()
      offAgy()
    }
  }, [api, loadProviderStates, projectId])

  // Limpa override de modelo ao trocar de IA
  useEffect(() => {
    setSelectedModel('')
  }, [selectedProvider])

  // Atualiza discretamente o estado real da expansão enquanto houver gerações pendentes no Flow
  useEffect(() => {
    if (!projectId || !api.editor?.getCinematicExpansionSession) return
    const active =
      expansionSession != null &&
      expansionSession.phase !== 'completed' &&
      expansionSession.phase !== 'cancelled' &&
      expansionSession.phase !== 'paused' &&
      expansionSession.phase !== 'failed'
    if (!active) return
    const timer = window.setInterval(() => {
      void api.editor
        .getCinematicExpansionSession(projectId)
        .then((fresh) => {
          if (fresh) setExpansionSession(fresh)
        })
        .catch(() => undefined)
    }, 3500)
    return () => window.clearInterval(timer)
  }, [api, expansionSession, projectId])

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
          onToast(res.error || 'Não foi possível atualizar a expansão cinematográfica.', 'error')
        } else if (action === 'pause') {
          onToast('Expansão cinematográfica pausada com segurança.', 'default')
        } else if (action === 'cancel') {
          onToast('Expansão cinematográfica cancelada preservando o projeto.', 'default')
        } else if (action === 'reconcile') {
          onToast('Expansão sincronizada com a timeline.', 'success')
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

  const handleRunAiDirector = useCallback(async () => {
    if (running || busy) return
    if (!resolvedSelection.ready) {
      onToast(resolvedSelection.reason, 'error')
      return
    }
    setRunning(true)
    setPendingApplyTimeline(null)
    try {
      const applyNow = autonomyMode !== 'assisted'
      const result = await api.editor.runAiDirector({
        projectId,
        timeline,
        provider: selectedProvider,
        autonomyMode: selectedProvider === 'manual' ? 'manual' : autonomyMode,
        preset,
        instruction: instruction.trim(),
        model: selectedModel.trim() || null,
        applyImmediately: applyNow,
      })
      setLastResult(result)
      if (!result.ok) {
        onToast(result.error || 'Falha ao executar o Diretor IA.', 'error')
        return
      }
      if (applyNow && result.nextTimeline) {
        onApplyTimeline(result.nextTimeline, result.summary)
      } else if (result.nextTimeline) {
        setPendingApplyTimeline(result.nextTimeline)
        onToast('Plano de edição pronto para revisão. Clique em "Aplicar na timeline".', 'success')
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      onToast(`Falha no Diretor IA: ${msg}`, 'error')
    } finally {
      setRunning(false)
    }
  }, [
    api,
    autonomyMode,
    busy,
    instruction,
    onApplyTimeline,
    onToast,
    preset,
    projectId,
    resolvedSelection.ready,
    resolvedSelection.reason,
    running,
    selectedModel,
    selectedProvider,
    timeline,
  ])

  const handleRunOpenCreativeEngine = useCallback(async () => {
    if (running || runningOpenEngine || busy) return
    if (!resolvedSelection.ready) {
      onToast(resolvedSelection.reason, 'error')
      return
    }
    if (!api.editor?.runOpenCreativeDirector) {
      onToast('Open Creative Engine indisponível neste ambiente.', 'error')
      return
    }
    setRunningOpenEngine(true)
    setPendingApplyTimeline(null)
    try {
      const applyNow = autonomyMode !== 'assisted'
      const res = await api.editor.runOpenCreativeDirector({
        projectId,
        timeline,
        provider: selectedProvider,
        autonomyMode: selectedProvider === 'manual' ? 'manual' : autonomyMode,
        instruction: instruction.trim(),
        model: selectedModel.trim() || null,
        applyImmediately: applyNow,
        permissions: {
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
        },
      })
      if (!res.ok || !res.session) {
        onToast(res.error || 'Falha ao executar o Open Creative Engine.', 'error')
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
          `Direção cinematográfica: ${res.session.brief.visualLanguage}`,
        )
        onToast(
          `Open Creative Engine concluído · QC ${res.session.qcScorecard.overallScore}/100 (${res.session.qcScorecard.approved ? 'Aprovado' : 'Com ressalvas'})`,
          res.session.qcScorecard.approved ? 'success' : 'default',
        )
      } else {
        setPendingApplyTimeline(res.session.finalTimeline)
        onToast('Direção cinematográfica pronta para revisão. Clique em "Aplicar na timeline".', 'success')
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      onToast(`Falha no Open Creative Engine: ${msg}`, 'error')
    } finally {
      setRunningOpenEngine(false)
    }
  }, [
    api,
    autonomyMode,
    busy,
    creativeFreedom,
    instruction,
    onApplyTimeline,
    onToast,
    projectId,
    resolvedSelection.ready,
    resolvedSelection.reason,
    running,
    runningOpenEngine,
    selectedModel,
    selectedProvider,
    timeline,
  ])

  const providerButtonLabel =
    selectedProvider === 'manual'
      ? 'Aplicar edição local'
      : `Editar com ${PROVIDER_CARDS.find((c) => c.id === selectedProvider)?.shortLabel ?? 'IA'}`

  const activeToolkit = openSession?.toolkitSnapshot ?? toolkitSnapshot
  const isCleanAutonomousUi = openSession?.autonomousModeCleanUi || autonomyMode !== 'assisted'

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="editor-ai-director-panel">
      <div className="flex h-[43px] shrink-0 items-center justify-between gap-2 border-b border-border px-3">
        <div className="flex items-center gap-1.5">
          <Bot className="h-3.5 w-3.5 text-accent" />
          <span className="text-xs font-semibold text-text">Editar com IA</span>
        </div>
        <button
          type="button"
          title="Atualizar status das IAs (somente leitura)"
          disabled={refreshingProviders}
          onClick={() => void loadProviderStates()}
          className="flex h-6 w-6 items-center justify-center rounded text-muted-2 hover:bg-hover hover:text-text disabled:opacity-40"
        >
          <RefreshCw className={cn('h-3.5 w-3.5', refreshingProviders && 'animate-spin')} />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-3 pb-4 pt-2.5">
        {/* 1. Troca automática imagem → vídeo */}
        <section className="rounded-[5px] border border-border bg-card p-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Film className="h-3.5 w-3.5 text-accent" />
              <span className="text-[11px] font-semibold text-text">Imagem → Vídeo automático</span>
            </div>
            <span
              className={cn(
                'rounded-full px-1.5 py-0.5 text-[9px] font-semibold tabular-nums',
                upgradeableImagesCount > 0
                  ? 'bg-accent-subtle text-accent'
                  : 'bg-emerald-500/15 text-emerald-300',
              )}
            >
              {upgradeableImagesCount > 0
                ? `${upgradeableImagesCount} pronto(s)`
                : 'Sincronizado'}
            </span>
          </div>

          <p className="mt-1 text-[10px] leading-relaxed text-muted-2">
            {upgradeableImagesCount > 0
              ? `${upgradeableImagesCount} cena(s) na timeline ainda estão com imagem provisória (Frame Real) e já têm vídeo correspondente pronto na biblioteca.`
              : 'Sempre que um vídeo ficar pronto ou for importado, o Atlas substitui automaticamente a imagem provisória preservando seus cortes e efeitos.'}
          </p>

          {upgradeableImagesCount > 0 ? (
            <button
              type="button"
              data-testid="editor-upgrade-frames-now"
              disabled={busy || running}
              onClick={onUpgradeFramesNow}
              className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-[4px] bg-accent px-2.5 py-1.5 text-[11px] font-semibold text-on-accent transition-colors hover:brightness-110 disabled:opacity-45"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Trocar {upgradeableImagesCount} imagem(ns) por vídeo agora
            </button>
          ) : null}
        </section>

        {/* 2. Seletor de qual IA usar */}
        <section className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-2">
              Escolher qual IA usar
            </span>
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center gap-1 text-[10px] font-medium text-muted hover:text-accent"
            >
              <Settings className="h-3 w-3" />
              Configurar
            </button>
          </div>

          <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Provedor de IA para edição">
            {PROVIDER_CARDS.map((card) => {
              const active = selectedProvider === card.id
              const isLocal = card.id === 'manual'
              const isReady = card.id === 'manual' ? true : readiness[card.id].ready
              const statusBadge = isLocal
                ? 'Local'
                : isReady
                  ? card.id === 'claude' && claudeStatus?.activeModality === 'claude_cli'
                    ? 'CLI OK'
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
                    'flex flex-col items-start rounded-[5px] border p-2 text-left transition-colors',
                    active
                      ? 'border-accent bg-accent-subtle/60 ring-1 ring-accent/35'
                      : 'border-border bg-card hover:border-border-strong hover:bg-hover/40',
                  )}
                >
                  <div className="flex w-full items-center justify-between gap-1">
                    <span className="text-[11px] font-semibold text-text">{card.shortLabel}</span>
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-semibold',
                        isLocal
                          ? 'bg-elevated text-muted'
                          : isReady
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-amber-500/15 text-amber-300',
                      )}
                    >
                      <span
                        className={cn(
                          'h-1.5 w-1.5 rounded-full',
                          isLocal ? 'bg-muted-2' : isReady ? 'bg-emerald-400' : 'bg-amber-400',
                        )}
                      />
                      {statusBadge}
                    </span>
                  </div>
                  <span className="mt-0.5 text-[9px] text-muted-2">{card.vendor}</span>
                </button>
              )
            })}
          </div>

          {!resolvedSelection.ready ? (
            <div
              data-testid="editor-ai-provider-offline-warning"
              className="rounded-[5px] border border-amber-500/35 bg-amber-500/10 p-2 text-[10px] leading-relaxed text-amber-200"
            >
              <div className="flex items-start gap-1.5">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-400" />
                <div className="space-y-1">
                  <p className="font-semibold">
                    {EDITING_DIRECTOR_PROVIDER_LABELS[selectedProvider]} indisponível
                  </p>
                  <p className="text-amber-200/85">{resolvedSelection.reason}</p>
                  <p className="text-[9px] text-amber-200/75">
                    O Atlas nunca troca de IA silenciosamente. Conecte em Configurações ou escolha outro provedor acima.
                  </p>
                  <div className="flex flex-wrap items-center gap-1 pt-0.5">
                    {(['antigravity', 'codex', 'claude'] as const)
                      .filter((p) => p !== selectedProvider && readiness[p].ready)
                      .map((alt) => (
                        <button
                          key={alt}
                          type="button"
                          onClick={() => handleSelectProvider(alt)}
                          className="inline-flex items-center gap-1 rounded border border-amber-400/50 bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-50 hover:bg-amber-500/30"
                        >
                          Usar {alt === 'antigravity' ? 'Antigravity' : alt === 'codex' ? 'Codex' : 'Claude'}
                        </button>
                      ))}
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="inline-flex items-center gap-1 rounded border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-100 hover:bg-amber-500/25"
                    >
                      <Settings className="h-3 w-3" />
                      Abrir Configurações
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {selectedProvider !== 'manual' && activeProviderModels.length > 0 ? (
            <label className="block space-y-1 pt-0.5">
              <span className="text-[10px] text-muted-2">Modelo (opcional)</span>
              <select
                value={selectedModel}
                onChange={(e) => setSelectedModel(e.target.value)}
                data-testid="editor-ai-model-select"
                className="w-full rounded-[4px] border border-border bg-input px-2 py-1 text-[11px] text-text outline-none focus:border-accent"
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
        </section>

        {/* 3. Modo de aplicação */}
        <section className="space-y-1">
          <span className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-2">
            Como aplicar
          </span>
          <div className="grid grid-cols-2 gap-1 rounded-[4px] border border-border-soft bg-input p-0.5">
            <button
              type="button"
              onClick={() => handleSelectAutonomy('autonomous_direction')}
              className={cn(
                'rounded-[3px] px-2 py-1 text-[10px] font-semibold transition-colors',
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
                'rounded-[3px] px-2 py-1 text-[10px] font-semibold transition-colors',
                autonomyMode === 'assisted'
                  ? 'bg-accent-subtle text-accent'
                  : 'text-muted hover:text-text',
              )}
            >
              Revisar plano antes
            </button>
          </div>
        </section>

        {/* 4. Preset + Instrução criativa */}
        <section className="space-y-2">
          <span className="block text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-2">
            Estilo de edição
          </span>
          <div className="flex flex-wrap gap-1">
            {EDITOR_AI_PRESETS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setPreset(item.id)}
                title={item.description}
                className={cn(
                  'rounded-full border px-2 py-0.5 text-[10px] font-medium transition-colors',
                  preset === item.id
                    ? 'border-accent bg-accent-subtle text-accent font-semibold'
                    : 'border-border bg-card text-muted hover:text-text',
                )}
              >
                {item.label}
              </button>
            ))}
          </div>

          <label className="block space-y-1">
            <span className="text-[10px] text-muted-2">Instrução para a IA (opcional)</span>
            <textarea
              rows={3}
              value={instruction}
              onChange={(e) => setInstruction(e.target.value)}
              data-testid="editor-ai-instruction-input"
              placeholder="Ex.: Clipe épico nível cinema: arco de cor quente no refrão, flashes e camera shake no drop, cortes multicâmera com punch-in, animações nos B-rolls e títulos AtlasMotion..."
              className="w-full resize-none rounded-[4px] border border-border bg-input px-2 py-1.5 text-[11px] leading-relaxed text-text outline-none placeholder:text-muted-2 focus:border-accent"
            />
          </label>

          <button
            type="button"
            data-testid="editor-run-open-creative-director"
            disabled={running || runningOpenEngine || busy || !resolvedSelection.ready}
            onClick={() => void handleRunOpenCreativeEngine()}
            className="flex w-full items-center justify-center gap-1.5 rounded-[5px] bg-accent px-3 py-2 text-[11px] font-semibold text-on-accent transition-colors hover:brightness-110 disabled:cursor-default disabled:opacity-45"
          >
            {runningOpenEngine ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Dirigindo obra (Open Creative Engine)…
              </>
            ) : (
              <>
                <Compass className="h-3.5 w-3.5" />
                Direção Cinematográfica Aberta (100% IA)
              </>
            )}
          </button>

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

          <label className="flex cursor-pointer items-center justify-between gap-2 rounded-[4px] border border-border-soft bg-input/50 px-2 py-1 text-[11px] text-muted">
            <span>Pesquisa cinematográfica web (somente leitura)</span>
            <input
              type="checkbox"
              checked={creativeFreedom.allowWebResearch}
              onChange={(e) =>
                handleChangeCreativeFreedom({ ...creativeFreedom, allowWebResearch: e.target.checked })
              }
              className="h-3.5 w-3.5 accent-accent"
            />
          </label>

          <button
            type="button"
            data-testid="editor-run-ai-director"
            disabled={running || runningOpenEngine || busy || !resolvedSelection.ready}
            onClick={() => void handleRunAiDirector()}
            className="flex w-full items-center justify-center gap-1.5 rounded-[5px] border border-border bg-elevated px-3 py-1.5 text-[11px] font-semibold text-text transition-colors hover:bg-hover disabled:cursor-default disabled:opacity-45"
          >
            {running ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Dirigindo edição…
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5 text-accent" />
                {providerButtonLabel}
              </>
            )}
          </button>

          <p className="text-[9px] leading-snug text-muted-2">
            Áudio master e clipes travados nunca são alterados. Você sempre pode desfazer com Ctrl+Z ou clicar em &quot;Restaurar IA&quot;.
          </p>
        </section>

        {/* 4B. Área do Diretor Criativo — Open Creative Engine (Seção 21: todos os 14 indicadores) */}
        {(openSession || activeToolkit) ? (
          <section
            data-testid="editor-open-creative-director-area"
            className="space-y-2 rounded-[5px] border border-border bg-card p-2.5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <Clapperboard className="h-3.5 w-3.5 text-accent" />
                <span className="text-[11px] font-semibold text-text">Área do Diretor Criativo</span>
              </div>
              {isCleanAutonomousUi ? (
                <span
                  data-testid="editor-clean-autonomous-badge"
                  className="rounded-full border border-border-soft bg-elevated px-1.5 py-0.5 text-[9px] font-medium text-muted"
                >
                  100% IA · Fluxo contínuo
                </span>
              ) : null}
            </div>

            {openSession ? (
              <div className="space-y-2">
                {/* 1. Diretor selecionado + 14. Revisão QC 17 critérios */}
                <div className="flex flex-wrap items-center justify-between gap-1.5 rounded-[4px] border border-border-soft bg-elevated/60 px-2 py-1.5">
                  <div className="text-[10px]">
                    <span className="text-muted-2">Diretor: </span>
                    <strong className="font-semibold text-text">
                      {EDITING_DIRECTOR_PROVIDER_LABELS[openSession.providerUsed]}
                    </strong>
                    {openSession.modelUsed ? (
                      <span className="ml-1 text-muted">({openSession.modelUsed})</span>
                    ) : null}
                  </div>
                  <span
                    data-testid="editor-qc-17-badge"
                    className={cn(
                      'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9px] font-semibold tabular-nums',
                      openSession.qcScorecard.approved
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-amber-500/15 text-amber-300',
                    )}
                  >
                    <ShieldCheck className="h-3 w-3" />
                    QC 17: {openSession.qcScorecard.overallScore}/100 ·{' '}
                    {openSession.qcScorecard.approved ? 'Aprovado' : 'Ajustar'}
                  </span>
                </div>

                {/* 2. Conceito cinematográfico + 3. Estratégia de montagem */}
                <div
                  data-testid="editor-director-concept-card"
                  className="space-y-1 rounded-[4px] border border-border-soft bg-input/60 p-2 text-[10px]"
                >
                  <p className="font-semibold text-text">{openSession.brief.visualLanguage}</p>
                  <p className="leading-relaxed text-muted">{openSession.brief.emotionalIntent}</p>
                  <div className="grid grid-cols-2 gap-1 pt-1 text-[9.5px] text-muted-2">
                    <span>
                      <strong className="text-muted">Abertura:</strong> {openSession.brief.openingStrategy.kind}
                    </span>
                    <span>
                      <strong className="text-muted">Clímax:</strong> {openSession.brief.climaxConstruction.kind}
                    </span>
                    <span>
                      <strong className="text-muted">Look:</strong>{' '}
                      {openSession.brief.photographicTreatment.baseColorGrade.lookName ?? 'Natural'}
                    </span>
                    <span>
                      <strong className="text-muted">Ritmo:</strong>{' '}
                      {openSession.brief.editingRhythm.restraintPreferred
                        ? 'Contenção limpa'
                        : `${openSession.brief.editingRhythm.targetShotDurationSec.min}–${openSession.brief.editingRhythm.targetShotDurationSec.max}s`}
                    </span>
                  </div>
                </div>

                {/* 11. Status da prévia & inspeção real */}
                <div
                  data-testid="editor-preview-inspection-status"
                  className="flex items-center justify-between gap-2 rounded-[4px] border border-border-soft bg-elevated/40 px-2 py-1 text-[9.5px] text-muted"
                >
                  <span className="inline-flex items-center gap-1">
                    <Activity className="h-3 w-3 text-accent" />
                    Prévia inspecionada ({openSession.mediaPackage.deliveryMode})
                  </span>
                  <span className="tabular-nums text-muted-2">
                    {openSession.mediaPackage.attachedImagePaths.length} frame(s) ·{' '}
                    {openSession.qcScorecard.realInspectionPerformed ? 'Inspeção real OK' : 'Sem inspeção'}
                  </span>
                </div>

                {/* 9. Experimentos de montagem (Laboratório A/B/C) */}
                <details
                  open
                  data-testid="editor-montage-lab-section"
                  className="rounded-[4px] border border-border-soft bg-elevated/35 px-2 py-1.5"
                >
                  <summary className="flex cursor-pointer items-center justify-between text-[10px] font-semibold text-text">
                    <span className="inline-flex items-center gap-1">
                      <FlaskConical className="h-3 w-3 text-accent" />
                      Laboratório de Montagem ({openSession.montageExperiment.comparedVariants.length} variantes)
                    </span>
                    <span className="text-[9px] font-normal text-accent">
                      Vencedor: {openSession.montageExperiment.winnerVariantId}
                    </span>
                  </summary>
                  <div className="mt-1.5 space-y-1">
                    {openSession.montageExperiment.comparedVariants.map((variant) => {
                      const isWinner = variant.variantId === openSession.montageExperiment.winnerVariantId
                      return (
                        <div
                          key={variant.variantId}
                          className={cn(
                            'flex items-center justify-between rounded px-1.5 py-1 text-[9.5px]',
                            isWinner ? 'bg-accent-subtle/60 text-text' : 'bg-input/60 text-muted',
                          )}
                        >
                          <span className="truncate font-medium">
                            {isWinner ? '★ ' : ''}
                            {variant.label}
                          </span>
                          <span className="shrink-0 tabular-nums text-muted-2">
                            {variant.weightedScore}/100 · {variant.previewInspected ? 'Prévia OK' : 'Estrutural'}
                          </span>
                        </div>
                      )
                    })}
                  </div>
                </details>

                {/* 8. Efeitos personalizados (Code Lab / HyperFrames) */}
                <details
                  data-testid="editor-codelab-section"
                  className="rounded-[4px] border border-border-soft bg-elevated/35 px-2 py-1.5"
                >
                  <summary className="flex cursor-pointer items-center justify-between text-[10px] font-semibold text-text">
                    <span className="inline-flex items-center gap-1">
                      <Layers className="h-3 w-3 text-accent" />
                      Efeitos personalizados ({openSession.customCompositions.length})
                    </span>
                  </summary>
                  <div className="mt-1 space-y-1 text-[9.5px] text-muted">
                    {openSession.customCompositions.length === 0 ? (
                      <p className="text-muted-2">Contenção aplicada — nenhum efeito programável forçado.</p>
                    ) : (
                      openSession.customCompositions.map((comp) => (
                        <div key={comp.recipeId} className="rounded bg-input/60 px-1.5 py-1">
                          <div className="font-medium text-text">{comp.name}</div>
                          <div className="text-[9px] text-muted-2">
                            {comp.format} · {comp.hasAlpha ? 'Alpha transparente' : 'Opaco'} · Editável
                          </div>
                        </div>
                      ))
                    )}
                  </div>
                </details>

                {/* 5. Referências pesquisadas & 6. Mídias externas (Stock) & 7. Flow/ComfyUI */}
                <details
                  data-testid="editor-research-stock-expansion-section"
                  className="rounded-[4px] border border-border-soft bg-elevated/35 px-2 py-1.5"
                >
                  <summary className="flex cursor-pointer items-center justify-between text-[10px] font-semibold text-text">
                    <span className="inline-flex items-center gap-1">
                      <BookOpen className="h-3 w-3 text-accent" />
                      Pesquisa ({openSession.researchReferences.length}) · Stock ({openSession.stockProvenance.length}) · Expansão ({openSession.expansionJobs.length})
                    </span>
                  </summary>
                  <div className="mt-1.5 space-y-1.5 text-[9.5px] text-muted">
                    {openSession.researchReferences.length > 0 ? (
                      <div className="space-y-0.5">
                        <p className="font-semibold text-text">Referências pesquisadas</p>
                        {openSession.researchReferences.slice(0, 4).map((ref) => (
                          <p key={ref.id}>• {ref.title} — {ref.authorialAdaptation}</p>
                        ))}
                      </div>
                    ) : null}
                    {openSession.stockActivity ? (
                      <div className="space-y-0.5 rounded bg-input/50 px-1.5 py-1">
                        <p className="font-semibold text-text">
                          Fontes ativas:{' '}
                          {openSession.stockActivity.availableSources.length > 0
                            ? openSession.stockActivity.availableSources.join(' · ')
                            : 'Nenhuma fonte ativa'}
                        </p>
                        {openSession.stockActivity.queriesExecuted.length > 0 ? (
                          <p>
                            Consultas ({openSession.stockActivity.queriesExecuted.length}):{' '}
                            {openSession.stockActivity.queriesExecuted.join('; ')} · Avaliados:{' '}
                            {openSession.stockActivity.candidatesEvaluated} · Selecionados:{' '}
                            {openSession.stockActivity.selectedCount} · Baixados:{' '}
                            {openSession.stockActivity.downloadedCount}
                            {openSession.stockActivity.deduplicatedCount > 0
                              ? ` (${openSession.stockActivity.deduplicatedCount} do cache)`
                              : ''}
                          </p>
                        ) : null}
                      </div>
                    ) : null}
                    {openSession.stockProvenance.length > 0 ? (
                      <div className="space-y-0.5">
                        <p className="inline-flex items-center gap-1 font-semibold text-text">
                          <ImageIcon className="h-3 w-3 text-accent" /> Mídias externas importadas &amp; licenças
                        </p>
                        {openSession.stockProvenance.map((st) => (
                          <p key={st.provenanceId}>
                            • [{st.origin}] {st.author} — {st.license}
                            {st.attributionRequired ? ' (atribuição obrigatória)' : ' (comercial OK)'}
                            {st.sha256 ? ` · SHA ${st.sha256.slice(0, 8)}` : ''}
                          </p>
                        ))}
                      </div>
                    ) : null}
                    {openSession.expansionJobs.length > 0 ? (
                      <div className="space-y-0.5">
                        <p className="font-semibold text-text">Gerações Flow / ComfyUI</p>
                        {openSession.expansionJobs.map((job) => (
                          <p key={job.jobId}>
                            • [{job.provider}] {job.artisticRationale} — {job.status}
                          </p>
                        ))}
                      </div>
                    ) : null}
                    {openSession.researchReferences.length === 0 &&
                    openSession.stockProvenance.length === 0 &&
                    openSession.expansionJobs.length === 0 ? (
                      <p className="text-muted-2">
                        Edição realizada integralmente com as mídias nativas da produção (custo externo US$ 0,00).
                      </p>
                    ) : null}
                  </div>
                </details>

                {/* 12. Decisões criativas + 13. Melhorias aplicadas / Self-Healing + 14. Detalhes QC 17 */}
                <details
                  data-testid="editor-decisions-qc-section"
                  className="rounded-[4px] border border-border-soft bg-elevated/35 px-2 py-1.5"
                >
                  <summary className="cursor-pointer text-[10px] font-semibold text-text">
                    Decisões ({openSession.creativeDecisions.length}) · Melhorias ({openSession.improvementsApplied.length}) · QC 17 critérios
                  </summary>
                  <div className="mt-1.5 space-y-1.5 text-[9.5px] text-muted">
                    {openSession.creativeDecisions.slice(0, 6).map((d, idx) => (
                      <p key={`dec-${idx}`}>• {d}</p>
                    ))}
                    {openSession.improvementsApplied.length > 0 ? (
                      <div className="border-t border-border-soft pt-1">
                        <p className="font-semibold text-text">Melhorias e Self-Healing</p>
                        {openSession.improvementsApplied.map((imp, idx) => (
                          <p key={`imp-${idx}`}>✓ {imp}</p>
                        ))}
                        {openSession.selfHealingEvents.map((ev, idx) => (
                          <p key={`heal-${idx}`} className="text-amber-300/90">
                            ↻ [{ev.step}] {ev.recoveryAction}
                          </p>
                        ))}
                      </div>
                    ) : null}
                    <div className="border-t border-border-soft pt-1">
                      {(() => {
                        const entries = Object.entries(openSession.qcScorecard.criteria) as Array<[string, number]>
                        const passedCount = entries.filter(([, score]) => score >= 75).length
                        return (
                          <>
                            <p className="font-semibold text-text">
                              Checklist QC ({passedCount}/{entries.length} aprovados)
                            </p>
                            <div className="mt-1 grid grid-cols-1 gap-0.5">
                              {entries.map(([key, score]) => (
                                <div key={key} className="flex items-center justify-between gap-2">
                                  <span className="truncate">
                                    {score >= 75 ? '✓' : '✕'} {QC_CRITERION_LABELS[key] ?? key}
                                  </span>
                                  <span className="shrink-0 tabular-nums text-muted-2">{score}/100</span>
                                </div>
                              ))}
                            </div>
                          </>
                        )
                      })()}
                    </div>
                  </div>
                </details>

                {/* 10. Versões da timeline (aplicar revisão ou desfazer) */}
                {pendingApplyTimeline && !lastResult ? (
                  <div className="flex items-center gap-1.5 pt-1">
                    <button
                      type="button"
                      data-testid="editor-ai-apply-plan"
                      onClick={() => {
                        onApplyTimeline(
                          pendingApplyTimeline,
                          `Direção cinematográfica: ${openSession.brief.visualLanguage}`,
                        )
                        setPendingApplyTimeline(null)
                      }}
                      className="flex flex-1 items-center justify-center gap-1 rounded-[4px] bg-accent px-2.5 py-1.5 text-[10px] font-semibold text-on-accent hover:brightness-110"
                    >
                      <Check className="h-3 w-3" />
                      Aplicar versão vencedora
                    </button>
                    <button
                      type="button"
                      onClick={() => setPendingApplyTimeline(null)}
                      className="rounded-[4px] border border-border bg-elevated px-2.5 py-1.5 text-[10px] font-medium text-muted hover:text-text"
                    >
                      Descartar
                    </button>
                  </div>
                ) : canUndo ? (
                  <button
                    type="button"
                    onClick={onUndo}
                    className="flex w-full items-center justify-center gap-1 rounded-[4px] border border-border bg-elevated px-2.5 py-1 text-[10px] font-medium text-muted hover:bg-hover hover:text-text"
                  >
                    <Undo2 className="h-3 w-3" />
                    Reverter versão da timeline (Ctrl+Z)
                  </button>
                ) : null}
              </div>
            ) : null}

            {/* 4. Ferramentas descobertas (Atlas Creative Toolkit) + Fontes de mídia disponíveis */}
            {stockSnapshot ? (
              <div
                data-testid="editor-stock-sources-pill"
                className="flex items-center justify-between gap-2 rounded-[4px] border border-border-soft bg-input/50 px-2 py-1 text-xs text-muted"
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
                  className="shrink-0 font-medium text-accent hover:underline"
                >
                  Configurar
                </button>
              </div>
            ) : null}

            {activeToolkit ? (
              <details
                data-testid="editor-creative-toolkit-section"
                className="rounded-[4px] border border-border-soft bg-input/50 px-2 py-1.5"
              >
                <summary className="flex cursor-pointer items-center justify-between text-[10px] font-medium text-muted hover:text-text">
                  <span className="inline-flex items-center gap-1">
                    <Wrench className="h-3 w-3 text-accent" />
                    Toolkit descoberto ({activeToolkit.tools.length} ferramentas · {activeToolkit.mcps.length} MCP)
                  </span>
                </summary>
                <div className="mt-1 space-y-0.5 text-[9.5px] text-muted-2">
                  {activeToolkit.tools.slice(0, 8).map((tool) => (
                    <div key={tool.id} className="flex items-center justify-between gap-2">
                      <span className="truncate text-muted">{tool.name}</span>
                      <span className="shrink-0">{tool.available ? 'Ativa' : 'Opcional'}</span>
                    </div>
                  ))}
                </div>
              </details>
            ) : null}
          </section>
        ) : null}

        {/* 5. Resultado / Plano gerado */}
        {lastResult ? (
          <section
            data-testid="editor-ai-director-result"
            className={cn(
              'space-y-2 rounded-[5px] border p-2.5',
              lastResult.ok
                ? 'border-border bg-card'
                : 'border-danger/40 bg-danger/10',
            )}
          >
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {lastResult.ok ? (
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                ) : (
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-danger" />
                )}
                <span className="text-[11px] font-semibold text-text">
                  {lastResult.ok ? 'Plano do Diretor IA' : 'Não foi possível editar'}
                </span>
              </div>
              {lastResult.providerUsed ? (
                <span className="rounded bg-elevated px-1.5 py-0.5 text-[9px] font-medium text-muted">
                  {lastResult.canonicalModel && lastResult.modelUsed && lastResult.canonicalModel !== lastResult.modelUsed
                    ? `${lastResult.modelUsed} → ${lastResult.canonicalModel}`
                    : lastResult.canonicalModel || lastResult.modelUsed || lastResult.providerUsed}
                </span>
              ) : null}
            </div>

            <p className="text-[10px] leading-relaxed text-text/90">
              {lastResult.ok ? lastResult.summary : lastResult.error}
            </p>

            {lastResult.ok && lastResult.upgradedImagesCount > 0 ? (
              <div className="rounded bg-emerald-500/15 px-2 py-1 text-[10px] font-medium text-emerald-200">
                {lastResult.upgradedImagesCount} imagem(ns) provisória(s) trocada(s) pelo vídeo real.
              </div>
            ) : null}

            {lastResult.ok && lastResult.operations.length > 0 ? (() => {
              const stats = summarizeAppliedAiOperations(lastResult.operations)
              const pills = [
                `${stats.total} ações`,
                stats.effects > 0 ? `${stats.effects} efeitos` : null,
                stats.transitions > 0 ? `${stats.transitions} transições` : null,
                stats.animations > 0 ? `${stats.animations} animações` : null,
                stats.cameraCuts > 0 ? `${stats.cameraCuts} cortes câmera` : null,
                stats.titles > 0 ? `${stats.titles} títulos` : null,
              ].filter((v): v is string => Boolean(v))

              return (
                <div className="space-y-1.5">
                  <div className="flex flex-wrap gap-1" data-testid="editor-ai-director-breakdown">
                    {pills.map((pill) => (
                      <span
                        key={pill}
                        className="rounded-full border border-border-soft bg-elevated px-1.5 py-0.5 text-[9px] font-semibold tabular-nums text-muted"
                      >
                        {pill}
                      </span>
                    ))}
                  </div>

                  {lastResult.editorialNotes.length > 0 ? (
                    <div className="space-y-0.5 rounded-[4px] border border-border-soft bg-elevated/50 px-2 py-1.5 text-[9.5px] leading-relaxed text-muted">
                      {lastResult.editorialNotes.slice(0, 5).map((note, idx) => (
                        <p key={`note-${idx}`}>• {note}</p>
                      ))}
                    </div>
                  ) : null}

                  <ul className="max-h-64 space-y-1 overflow-y-auto pr-1 text-[10px] text-muted">
                    {lastResult.operations.map((op, index) => (
                      <li key={`${op.type}-${index}`} className="flex items-start gap-1.5">
                        <Wand2 className="mt-0.5 h-3 w-3 shrink-0 text-accent" />
                        <span>
                          <strong className="font-medium text-text">{describeOperation(op)}</strong>
                          {op.reason ? ` — ${op.reason}` : ''}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )
            })() : null}

            {lastResult.costNote ? (
              <p className="border-t border-border-soft pt-1.5 text-[9px] leading-snug text-muted-2">
                {lastResult.costNote}
              </p>
            ) : null}

            {pendingApplyTimeline ? (
              <div className="flex items-center gap-1.5 pt-1">
                <button
                  type="button"
                  data-testid="editor-ai-apply-plan"
                  onClick={() => {
                    onApplyTimeline(pendingApplyTimeline, lastResult.summary)
                    setPendingApplyTimeline(null)
                  }}
                  className="flex flex-1 items-center justify-center gap-1 rounded-[4px] bg-accent px-2.5 py-1.5 text-[10px] font-semibold text-on-accent hover:brightness-110"
                >
                  <Check className="h-3 w-3" />
                  Aplicar na timeline
                </button>
                <button
                  type="button"
                  onClick={() => setPendingApplyTimeline(null)}
                  className="rounded-[4px] border border-border bg-elevated px-2.5 py-1.5 text-[10px] font-medium text-muted hover:text-text"
                >
                  Descartar
                </button>
              </div>
            ) : lastResult.ok && canUndo ? (
              <button
                type="button"
                onClick={onUndo}
                className="flex w-full items-center justify-center gap-1 rounded-[4px] border border-border bg-elevated px-2.5 py-1 text-[10px] font-medium text-muted hover:bg-hover hover:text-text"
              >
                <Undo2 className="h-3 w-3" />
                Desfazer edição da IA (Ctrl+Z)
              </button>
            ) : null}
          </section>
        ) : null}
      </div>
    </div>
  )
}
