import { summarizeEditorAiUsage } from '@shared/editor/editorAiUsage'
import type { DirectorInstructionState } from '../../../shared/creativeEngine/directorInstructionTrace'
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react'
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
  isFreeEditingDirectorProvider,
  normalizeEditingDirectorAutonomyMode,
  normalizeEditingDirectorProvider,
  resolveEditingDirectorSelection,
  type EditingDirectorAutonomyMode,
  type EditingDirectorProvider,
  type EditingDirectorReadinessMap,
} from '@shared/agents/claude'
import {
  AI_AUTO_ROTATION_ORDER,
  AI_PROVIDERS,
  type AiModelsSnapshot,
  type AiProviderId,
} from '@shared/aiModels/contracts'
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
import { VoiceConversationButton, VoiceConversationPanel } from '../voice/VoiceConversation'
import { VoiceAudioPlayer } from '../voice/VoiceAudioPlayer'
import { VoiceErrorNotice, VoiceRecordButton, VoiceRecordingBar } from '../voice/VoiceComposerControls'
import { useVoiceConversation } from '../../hooks/useVoiceConversation'
import { useVoiceRecorder } from '../../hooks/useVoiceRecorder'
import { composeVoiceAndText, type VoiceAudioMeta } from '@shared/voice/voiceInput'
import {
  applyChatTurnEvent,
  createPendingChatTurn,
  getEditorChatActionLabel,
  isTerminalChatTurnPhase,
  mergeConversationWithPendingTurns,
  newClientMessageId,
  type ChatDisplayMessage,
  type ChatTurnLatencyMetrics,
  type EditorChatAction,
  type EditorAtlasFlowPlanSummary,
  type PendingChatTurn,
} from '@shared/editor/editorChatTurn'

const DIRECTOR_PROVIDER_IDS = new Set([
  'claude',
  'codex',
  'antigravity',
  'free_auto',
  'groq',
  'cloudflare',
  'google',
  'mistral',
  'openrouter',
  'manual',
])

const PENDING_PHASE_LABELS: Record<string, string> = {
  sending: 'Enviando',
  processing: 'Pensando',
  streaming: 'Respondendo',
  cancelled: 'Interrompido',
  error: 'Falhou',
  completed: 'Concluído',
}

/**
 * Etapa 8B: ênfase inline das respostas (`**negrito**`) sem HTML arbitrário — o texto do
 * provedor nunca é injetado como markup; apenas pares de `**` viram <strong>.
 */
function renderInlineEmphasis(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*\n]+\*\*)/g)
  if (parts.length === 1) return text
  return parts.map((part, index) =>
    /^\*\*[^*\n]+\*\*$/.test(part) ? (
      <strong key={index} className="font-semibold">
        {part.slice(2, -2)}
      </strong>
    ) : (
      part
    ),
  )
}

/** Etapa 8B: bolha de mensagem (persistida, otimista ou pendente com streaming). */
function ChatMessageBubble({
  message,
  providerLabel,
  onRetry,
}: {
  message: ChatDisplayMessage
  providerLabel: string
  onRetry: (() => void) | null
}) {
  const isUser = message.role === 'user'
  const pending = message.pending
  const waiting = !isUser && pending && (pending.phase === 'sending' || pending.phase === 'processing') && !message.text
  return (
    <div
      data-testid={`editor-conversation-msg-${message.role}`}
      data-pending-phase={pending?.phase}
      aria-busy={waiting ? true : undefined}
      className={cn(
        'max-w-[92%] rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed [@min-width(24rem)]:max-w-[85%]',
        isUser ? 'ml-auto bg-accent-subtle/70 text-text' : 'mr-auto bg-card text-text',
        isUser && pending?.phase === 'sending' && 'opacity-80',
      )}
    >
      <p className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted">
        {isUser
          ? 'Você'
          : `Atlas AI Director${message.provider ? ` · ${message.provider}` : pending ? ` · ${providerLabel}` : ''}`}
      </p>
      {isUser && message.voiceAudio ? (
        <div className="mb-2">
          <VoiceAudioPlayer audio={message.voiceAudio} variant="bubble" />
        </div>
      ) : null}
      {waiting ? (
        <p className="flex items-center gap-2 text-muted" role="status">
          <span className="inline-flex gap-0.5" aria-hidden>
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted" />
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted [animation-delay:150ms]" />
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-muted [animation-delay:300ms]" />
          </span>
          <span className="text-xs">{pending?.stageMessage || PENDING_PHASE_LABELS[pending?.phase ?? 'processing']}…</span>
        </p>
      ) : (
        <p className="whitespace-pre-wrap break-words">
          {message.text ? (isUser ? message.text : renderInlineEmphasis(message.text)) : message.error || message.cancelled ? '' : '—'}
          {!isUser && pending?.phase === 'streaming' ? (
            <span className="ml-0.5 inline-block h-3.5 w-1.5 translate-y-0.5 animate-pulse bg-muted" aria-hidden />
          ) : null}
        </p>
      )}
      {!isUser && pending?.phase === 'streaming' && pending.stageMessage ? (
        <p className="mt-1 flex items-center gap-1.5 text-xs text-muted" role="status">
          <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
          <span className="truncate">{pending.stageMessage}</span>
        </p>
      ) : null}
      {message.cancelled ? <p className="mt-1 text-[11px] text-muted">Interrompido a seu pedido.</p> : null}
      {message.error ? (
        <p role="alert" className="mt-1 text-xs text-danger">
          {isUser ? 'Não enviada: ' : 'Erro: '}
          {message.error}
        </p>
      ) : null}
      {onRetry ? (
        <button
          type="button"
          data-testid="editor-chat-retry"
          onClick={onRetry}
          className="mt-1.5 text-[11px] font-semibold text-accent hover:underline"
        >
          Tentar novamente
        </button>
      ) : null}
      {message.executionSummary ? <p className="mt-1 text-[11px] text-muted">{message.executionSummary}</p> : null}
      {!isUser && message.aiUsage ? (
        <p className="mt-1 text-[11px] text-muted" title="Contagem informada pelo provedor; não representa necessariamente cobrança ou limite da assinatura.">
          {message.aiUsage.tokens?.totalTokens != null
            ? `${message.aiUsage.tokens.totalTokens.toLocaleString('pt-BR')} tokens informados`
            : 'Tokens não informados pelo provedor'} · {message.aiUsage.promptChars.toLocaleString('pt-BR')} caracteres enviados
        </p>
      ) : null}
      {!isUser && message.toolsInvoked && message.toolsInvoked.length > 0 ? (
        <details data-testid="editor-chat-tools-summary" className="mt-1.5 text-xs text-muted">
          <summary className="cursor-pointer select-none hover:text-text">
            {message.toolsInvoked.length} ferramenta(s) utilizada(s)
          </summary>
          <ul className="mt-1 space-y-0.5 pl-2">
            {message.toolsInvoked.map((tool, idx) => (
              <li key={`${tool.toolName}-${idx}`} className="truncate">
                {tool.toolName} · {tool.status === 'ok' ? 'ok' : 'falhou'}
                {typeof tool.durationMs === 'number' ? ` (${tool.durationMs} ms)` : ''}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  )
}

/** Etapa 8B: latência observada no renderer para o último envio (mais a do backend). */
interface ChatClientLatency {
  clientMessageId: string
  /** Clique → primeiro quadro com a bolha otimista pintada. */
  paintMs: number | null
  /** Clique → ack do IPC. */
  ackMs: number | null
  server: ChatTurnLatencyMetrics | null
}

const PROVIDER_CARDS: Array<{
  id: EditingDirectorProvider
  shortLabel: string
  vendor: string
}> = [
  { id: 'claude', shortLabel: 'Claude', vendor: 'Anthropic' },
  { id: 'codex', shortLabel: 'Codex', vendor: 'OpenAI' },
  { id: 'antigravity', shortLabel: 'Antigravity', vendor: 'Google' },
  { id: 'free_auto', shortLabel: 'Grátis (Auto)', vendor: 'Rodízio gratuito' },
  { id: 'groq', shortLabel: 'Groq (Grátis)', vendor: 'Groq · Grátis' },
  { id: 'google', shortLabel: 'Gemini (Grátis)', vendor: 'Google · Grátis' },
  { id: 'cloudflare', shortLabel: 'Cloudflare (Grátis)', vendor: 'Cloudflare · Grátis' },
  { id: 'mistral', shortLabel: 'Mistral (Grátis)', vendor: 'Mistral · Grátis' },
  { id: 'openrouter', shortLabel: 'OpenRouter (Grátis)', vendor: 'OpenRouter :free' },
  { id: 'manual', shortLabel: 'Local', vendor: 'No computador' },
]

function buildFreeProviderModels(provider: AiProviderId): AgentModelInfo[] {
  return AI_PROVIDERS[provider].editorModels.map((model) => ({
    id: model.id,
    label: model.label,
    inputModalities: model.supportsVision ? ['text', 'image'] : ['text'],
  }))
}

function summarizeFreeAutoReadiness(snapshot: AiModelsSnapshot | null): { ready: boolean; detail: string } {
  if (!snapshot) {
    return { ready: false, detail: 'Configure provedores gratuitos em Configurações → Assistentes de IA.' }
  }
  if (!snapshot.enabled) {
    return { ready: false, detail: 'Modelos gratuitos desligados. Ligue em Configurações → Assistentes de IA.' }
  }
  const configured = AI_AUTO_ROTATION_ORDER
    .map((id) => snapshot.providers.find((item) => item.id === id))
    .filter((view): view is NonNullable<typeof view> => Boolean(view && view.keyHint !== null))
  if (configured.length === 0) {
    return { ready: false, detail: 'Nenhuma IA gratuita conectada. Adicione chaves em Configurações → Assistentes de IA.' }
  }
  const available = configured.filter(
    (view) => (view.status === 'connected' || view.status === 'key_saved' || view.status === 'unavailable') && view.usedToday < view.dailyLimit,
  )
  const totalLimit = configured.reduce((sum, view) => sum + view.dailyLimit, 0)
  const totalRemaining = available.reduce((sum, view) => sum + Math.max(0, view.dailyLimit - view.usedToday), 0)
  if (available.length === 0) {
    return { ready: false, detail: 'Todas as IAs gratuitas conectadas atingiram o limite agora.' }
  }
  return {
    ready: true,
    detail: `Rodízio automático · ${totalRemaining}/${totalLimit} pedidos hoje (${available.map((v) => v.name).join(' → ')})`,
  }
}

function summarizeFreeProviderReadiness(
  snapshot: AiModelsSnapshot | null,
  provider: AiProviderId,
): { ready: boolean; detail: string } {
  const name = AI_PROVIDERS[provider].name
  if (!snapshot) {
    return { ready: false, detail: `Configure ${name} em Configurações → Assistentes de IA.` }
  }
  if (!snapshot.enabled) {
    return { ready: false, detail: `Modelos gratuitos desligados. Ligue em Configurações → Assistentes de IA.` }
  }
  const view = snapshot.providers.find((item) => item.id === provider)
  if (!view || view.status === 'no_key') {
    return { ready: false, detail: `${name} sem chave configurada.` }
  }
  if (view.status === 'key_refused') {
    return { ready: false, detail: `Chave da ${name} recusada. Troque em Configurações.` }
  }
  const canAutoRotate = snapshot.autoRotate !== false
  if (view.status === 'paused' || view.usedToday >= view.dailyLimit) {
    if (canAutoRotate) {
      const backup = AI_AUTO_ROTATION_ORDER
        .filter((id) => id !== provider)
        .map((id) => snapshot.providers.find((item) => item.id === id))
        .find((item) => Boolean(item && item.keyHint !== null && (item.status === 'connected' || item.status === 'key_saved') && item.usedToday < item.dailyLimit))
      if (backup) {
        const backupRemaining = Math.max(0, backup.dailyLimit - backup.usedToday)
        return {
          ready: true,
          detail: `${name} no limite · troca automática pronta (${backup.name} · ${backupRemaining}/${backup.dailyLimit} hoje)`,
        }
      }
    }
    return view.status === 'paused'
      ? { ready: false, detail: `${name} em pausa temporária por limite.` }
      : { ready: false, detail: `Limite diário atingido (${view.usedToday}/${view.dailyLimit} hoje).` }
  }
  const remaining = Math.max(0, view.dailyLimit - view.usedToday)
  return {
    ready: true,
    detail: `Modo grátis · ${remaining}/${view.dailyLimit} pedidos hoje`,
  }
}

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

export interface IncomingAiPromptDraft {
  text: string
  replaceExisting?: boolean
  nonce: number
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
  incomingPromptDraft?: IncomingAiPromptDraft | null
  onConsumeIncomingPromptDraft?: (nonce: number) => void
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
  incomingPromptDraft = null,
  onConsumeIncomingPromptDraft,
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
  const [aiModelsSnapshot, setAiModelsSnapshot] = useState<AiModelsSnapshot | null>(null)
  const [modelsByProvider, setModelsByProvider] = useState<{
    claude: AgentModelInfo[]
    codex: AgentModelInfo[]
    antigravity: AgentModelInfo[]
    free_auto: AgentModelInfo[]
    groq: AgentModelInfo[]
    cloudflare: AgentModelInfo[]
    google: AgentModelInfo[]
    mistral: AgentModelInfo[]
    openrouter: AgentModelInfo[]
  }>(() => ({
    claude: [],
    codex: [],
    antigravity: [],
    free_auto: [],
    groq: buildFreeProviderModels('groq'),
    cloudflare: buildFreeProviderModels('cloudflare'),
    google: buildFreeProviderModels('google'),
    mistral: buildFreeProviderModels('mistral'),
    openrouter: buildFreeProviderModels('openrouter'),
  }))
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
    // Etapa 8B: o compositor só restaura o RASCUNHO do usuário; o pedido de uma sessão já
    // enviada fica no histórico (nunca volta ao campo, evitando reenvio acidental).
    try {
      return window.sessionStorage.getItem(`atlas-director-prompt:${projectId}`) ?? ''
    } catch {
      return ''
    }
  })
  const [voiceDraft, setVoiceDraft] = useState<VoiceAudioMeta | null>(null)
  const voice = useVoiceRecorder()
  const [promptExpanded, setPromptExpanded] = useState(false)
  const [panelCollapsed, setPanelCollapsed] = useState(false)
  // Consolidação 8A: seletor compacto de provedor e detalhes recolhidos.
  const [providerPickerOpen, setProviderPickerOpen] = useState(false)
  const [techDetailsOpen, setTechDetailsOpen] = useState(false)
  const [runningOpenEngine, setRunningOpenEngine] = useState(false)
  const [refreshingProviders, setRefreshingProviders] = useState(false)
  const [pendingApplyTimeline, setPendingApplyTimeline] = useState<EditorTimeline | null>(null)
  const [openSession, setOpenSession] = useState<CreativeDirectorSessionSnapshot | null>(initialCreativeSession)
  const [atlasFlowPlan, setAtlasFlowPlan] = useState<EditorAtlasFlowPlanSummary | null>(null)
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
  // Interface de chat agêntico: rolagem automática do histórico.
  const conversationScrollRef = useRef<HTMLDivElement | null>(null)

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

  const instructionRef = useRef(instruction)
  instructionRef.current = instruction
  const lastAppliedDraftNonceRef = useRef<number | null>(null)

  useEffect(() => {
    if (!incomingPromptDraft) return
    if (lastAppliedDraftNonceRef.current === incomingPromptDraft.nonce) return
    lastAppliedDraftNonceRef.current = incomingPromptDraft.nonce
    setPanelCollapsed(false)

    const incomingText = incomingPromptDraft.text ?? ''
    const shouldApplyText =
      Boolean(incomingText.trim()) &&
      (incomingPromptDraft.replaceExisting === true || !instructionRef.current.trim())
    if (shouldApplyText) {
      handleInstructionChange(incomingText)
      setPromptExpanded(true)
      onToast('Pedido Remotion pronto no chat — ajuste se quiser e aperte Enter.', 'default')
    } else {
      onToast('Editar IA aberto — complete seu pedido e aperte Enter.', 'default')
    }
    onConsumeIncomingPromptDraft?.(incomingPromptDraft.nonce)

    const rafId = window.requestAnimationFrame(() => {
      const el = document.getElementById('atlas-director-prompt-textarea')
      if (el instanceof HTMLTextAreaElement) {
        el.focus()
        const end = el.value.length
        el.setSelectionRange(end, end)
        el.scrollIntoView({ block: 'nearest' })
      }
    })
    return () => window.cancelAnimationFrame(rafId)
  }, [handleInstructionChange, incomingPromptDraft, onConsumeIncomingPromptDraft, onToast])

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
      const [cl, cx, ag, caps, freeSnap] = await Promise.all([
        api.claude.status().catch(() => null),
        api.codex.status().catch(() => null),
        api.antigravity.status().catch(() => null),
        api.agents.getCapabilities().catch(() => null),
        api.aiModels?.getSnapshot ? api.aiModels.getSnapshot().catch(() => null) : Promise.resolve(null),
      ])
      if (cl) setClaudeStatus(cl)
      if (cx) setCodexStatus(cx)
      if (ag) setAgyStatus(ag)
      if (freeSnap) setAiModelsSnapshot(freeSnap)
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
          free_auto: [],
          groq: buildFreeProviderModels('groq'),
          cloudflare: buildFreeProviderModels('cloudflare'),
          google: buildFreeProviderModels('google'),
          mistral: buildFreeProviderModels('mistral'),
          openrouter: buildFreeProviderModels('openrouter'),
        })
      }
    } finally {
      setRefreshingProviders(false)
    }
  }, [api, initialAutonomyMode])

  useEffect(() => {
    let current = true
    setAtlasFlowPlan(null)
    if (projectId) void api.editor.getAtlasFlowPlan?.(projectId).then(plan => {
      if (current) setAtlasFlowPlan(plan)
    }).catch(() => undefined)
    return () => { current = false }
  }, [api, projectId])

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
      free_auto: summarizeFreeAutoReadiness(aiModelsSnapshot),
      groq: summarizeFreeProviderReadiness(aiModelsSnapshot, 'groq'),
      cloudflare: summarizeFreeProviderReadiness(aiModelsSnapshot, 'cloudflare'),
      google: summarizeFreeProviderReadiness(aiModelsSnapshot, 'google'),
      mistral: summarizeFreeProviderReadiness(aiModelsSnapshot, 'mistral'),
      openrouter: summarizeFreeProviderReadiness(aiModelsSnapshot, 'openrouter'),
    }),
    [agyStatus, aiModelsSnapshot, claudeStatus, codexStatus],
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
      setSelectedModel('')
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
      allowFlowNewImages: true,
      allowFlowExpansion: true,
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

  // Etapa 8B: envio com Optimistic UI. A mensagem aparece e o campo limpa no mesmo frame do
  // clique; o backend devolve um ack imediato e a execução segue assíncrona por eventos.
  const [pendingTurns, setPendingTurns] = useState<PendingChatTurn[]>([])
  const [lastLatency, setLastLatency] = useState<ChatClientLatency | null>(null)
  const advancedSettingsRef = useRef<HTMLDetailsElement>(null)
  const expansionStatusRef = useRef<HTMLDivElement>(null)
  const inFlightRef = useRef(false)
  /** Conversa por voz: quem espera a resposta de cada turno. */
  const spokenTurnsRef = useRef(new Map<string, { resolve: (reply: string) => void; reject: (error: Error) => void }>())
  const pendingTurnsRef = useRef<PendingChatTurn[]>([])
  pendingTurnsRef.current = pendingTurns
  const activeTurn = useMemo(
    () => pendingTurns.find((turn) => !isTerminalChatTurnPhase(turn.phase)) ?? null,
    [pendingTurns],
  )
  const sendingChat = activeTurn != null
  const supervisedRunning = supervisedSession?.status === 'running'

  const updatePendingTurn = useCallback(
    (clientMessageId: string, update: (turn: PendingChatTurn) => PendingChatTurn) => {
      setPendingTurns((prev) => prev.map((turn) => (turn.clientMessageId === clientMessageId ? update(turn) : turn)))
    },
    [],
  )

  // Restaura a bolha pendente quando o painel remonta com um turno ainda em execução.
  useEffect(() => {
    if (!projectId || typeof api.editor?.getActiveChatTurn !== 'function') return
    let cancelled = false
    void api.editor
      .getActiveChatTurn(projectId)
      .then((snapshot) => {
        if (cancelled || !snapshot) return
        setPendingTurns((prev) => {
          if (prev.some((turn) => turn.clientMessageId === snapshot.clientMessageId)) return prev
          return [
            ...prev,
            {
              ...createPendingChatTurn(snapshot.clientMessageId, snapshot.userText, snapshot.startedAtEpochMs),
              action: snapshot.action,
              turnId: snapshot.turnId,
              phase: snapshot.phase,
              stage: snapshot.stage,
              stageMessage: snapshot.message,
              streamingText: snapshot.partialText,
              route: snapshot.route,
            },
          ]
        })
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [api, projectId])

  // Eventos de ciclo de vida do turno (processando → streaming → concluído/cancelado/erro).
  useEffect(() => {
    if (typeof api.editor?.onChatTurnEvent !== 'function') return
    return api.editor.onChatTurnEvent((event) => {
      if (event.projectId !== projectId) return
      updatePendingTurn(event.clientMessageId, (turn) => applyChatTurnEvent(turn, event))
      if (!isTerminalChatTurnPhase(event.phase)) return
      const spokenTurn = spokenTurnsRef.current.get(event.clientMessageId)
      if (spokenTurn) {
        spokenTurnsRef.current.delete(event.clientMessageId)
        if (event.phase === 'error') spokenTurn.reject(new Error(event.error || 'A IA não concluiu a resposta.'))
        else spokenTurn.resolve(event.phase === 'cancelled' ? 'Interrompido a seu pedido.' : event.text ?? '')
      }
      if (event.metrics) {
        setLastLatency((prev) =>
          prev && prev.clientMessageId === event.clientMessageId ? { ...prev, server: event.metrics ?? null } : prev,
        )
        console.info('[atlas-chat-latency] turno', event.phase, event.metrics)
      }
      const result = event.result as
        | {
            appliedToProject?: boolean
            session?: CreativeDirectorSessionSnapshot | null
            cinematicExpansionSession?: CinematicExpansionSessionState | null
          }
        | null
        | undefined
      if (result?.session) {
        setOpenSession(result.session)
        if (result.session.cinematicExpansionSession) setExpansionSession(result.session.cinematicExpansionSession)
        if (result.session.toolkitSnapshot?.tools?.length) setToolkitSnapshot(result.session.toolkitSnapshot)
        if (!result.appliedToProject && result.session.finalTimeline && autonomyMode === 'assisted') {
          setPendingApplyTimeline(result.session.finalTimeline)
        }
      }
      if (result?.cinematicExpansionSession) setExpansionSession(result.cinematicExpansionSession)
      void loadConversation()
      if (api.aiModels?.getSnapshot) {
        void api.aiModels.getSnapshot().then((fresh) => { if (fresh) setAiModelsSnapshot(fresh) }).catch(() => undefined)
      }
      // Native plans are separate from historic expansion sessions; refresh after every terminal turn.
      void api.editor.getAtlasFlowPlan?.(projectId).then(setAtlasFlowPlan).catch(() => undefined)
      // Sessões antigas continuam disponíveis para acompanhar resultados existentes.
      void api.editor
        .getCinematicExpansionSession?.(projectId)
        .then((fresh) => {
          if (fresh) setExpansionSession(fresh)
        })
        .catch(() => undefined)
      // Cancelamento: o executor grava a resposta parcial logo depois do evento terminal.
      if (event.phase === 'cancelled') window.setTimeout(() => void loadConversation(), 1500)
    })
  }, [api, autonomyMode, loadConversation, projectId, updatePendingTurn])

  // Remove turnos terminais já refletidos no histórico persistido (sem duplicar bolhas).
  useEffect(() => {
    const messages = conversation?.messages ?? []
    if (pendingTurns.length === 0) return
    const answered = new Set(messages.filter((m) => m.role === 'assistant' && m.turnId).map((m) => m.turnId as string))
    const persistedUsers = new Set(messages.filter((m) => m.clientMessageId).map((m) => m.clientMessageId as string))
    const remaining = pendingTurns.filter(
      (turn) =>
        !(isTerminalChatTurnPhase(turn.phase) && turn.turnId && answered.has(turn.turnId) && persistedUsers.has(turn.clientMessageId)),
    )
    if (remaining.length !== pendingTurns.length) setPendingTurns(remaining)
  }, [conversation?.messages, pendingTurns])

  const handleSendChatMessage = useCallback(
    (options?: { text?: string; action?: EditorChatAction; retryClientMessageId?: string; voiceAudio?: VoiceAudioMeta | null; spoken?: boolean }): string | null => {
      const action = options?.action
      const text = action
        ? getEditorChatActionLabel(action, autonomyMode === 'assisted')
        : (options?.text ?? instruction).trim()
      const effectiveVoice =
        action ? null : options?.voiceAudio !== undefined ? options.voiceAudio : voiceDraft
      if (!projectId || !text) return null
      // Guarda síncrona contra duplo clique/Enter repetido antes do re-render.
      if (inFlightRef.current || pendingTurnsRef.current.some((turn) => !isTerminalChatTurnPhase(turn.phase))) return null
      if (action?.kind !== 'generate_broll' && !resolvedSelection.ready) {
        onToast(resolvedSelection.reason, 'error')
        return null
      }
      inFlightRef.current = true
      const t0 = performance.now()
      const clientMessageId = options?.retryClientMessageId ?? newClientMessageId()
      setPendingTurns((prev) => [
        ...prev.filter((turn) => turn.clientMessageId !== clientMessageId && !(turn.phase === 'error' && !turn.turnId)),
        { ...createPendingChatTurn(clientMessageId, text, Date.now(), effectiveVoice), action },
      ])
      if (!action && options?.text === undefined) handleInstructionChange('')
      if (!action && !options?.spoken) setVoiceDraft(null)
      // Instrumentação: tempo até o primeiro quadro pintado com a bolha otimista.
      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          const paintMs = Math.round(performance.now() - t0)
          setLastLatency((prev) => ({
            clientMessageId,
            paintMs,
            ackMs: prev?.clientMessageId === clientMessageId ? prev.ackMs : null,
            server: prev?.clientMessageId === clientMessageId ? prev.server : null,
          }))
          console.info('[atlas-chat-latency] envio visível em', paintMs, 'ms')
        })
      })

      const failBeforeAck = (message: string) => {
        updatePendingTurn(clientMessageId, (turn) => ({ ...turn, phase: 'error', error: message }))
        if (options?.spoken) {
          spokenTurnsRef.current.get(clientMessageId)?.reject(new Error(message))
          spokenTurnsRef.current.delete(clientMessageId)
          return
        }
        // Nunca perde o texto: devolve ao compositor se o usuário ainda não digitou outra coisa.
        if (!action) {
          setInstruction((current) => (current.trim() ? current : text))
          if (effectiveVoice) setVoiceDraft(effectiveVoice)
        }
      }

      const wantsCorrection = /\b(corrija|corrij|conserte|refa[çc]a|refa[cs]a|ajuste|ajustar|mude|mudar|remova|retire|aplique)\b/i.test(text)
      const permissions = {
        allowWebResearch: creativeFreedom.allowWebResearch,
        allowStockFootageSearch: creativeFreedom.allowExternalStockMedia,
        allowStockDownload: creativeFreedom.allowExternalStockMedia || creativeFreedom.allowPersonalLibrary,
        allowPersonalLibrary: creativeFreedom.allowPersonalLibrary,
        allowCreativeCodeLab: creativeFreedom.allowLocalCustomCompositions,
        allowHyperFramesRender: creativeFreedom.allowLocalCustomCompositions,
        allowFlowNewImages: true,
        allowFlowExpansion: true,
        allowComfyExpansion: creativeFreedom.allowComfyAdditionalTakes,
        brollExpansionQuantityMode: creativeFreedom.brollExpansionQuantityMode ?? 'intelligent',
        brollExpansionCustomCount: creativeFreedom.brollExpansionCustomCount ?? null,
        autonomousFullPostProduction: autonomyMode !== 'assisted',
      }

      if (typeof api.editor?.startChatTurn !== 'function') {
        failBeforeAck('Envio indisponível neste ambiente.')
        inFlightRef.current = false
        return null
      }
      const clientSentAtEpochMs = Date.now()
      void api.editor
        .startChatTurn({
          projectId,
          clientMessageId,
          userText: action ? '' : text,
          action,
          provider: selectedProvider,
          model: selectedModel.trim() || null,
          autonomyMode: !action && selectedProvider === 'manual' ? 'manual' : autonomyMode,
          applyCorrections: wantsCorrection,
          permissions,
          clientSentAtEpochMs,
          ...(effectiveVoice ? { voiceAudio: effectiveVoice } : {}),
        })
        .then((res) => {
          const ackMs = Math.round(performance.now() - t0)
          setLastLatency((prev) =>
            prev?.clientMessageId === clientMessageId
              ? { ...prev, ackMs }
              : { clientMessageId, paintMs: null, ackMs, server: null },
          )
          if (!res.ok) {
            failBeforeAck(res.error || 'Não foi possível enviar a mensagem.')
            return
          }
          updatePendingTurn(clientMessageId, (turn) => ({
            ...turn,
            turnId: turn.turnId ?? res.turnId,
            route: turn.route ?? res.route,
            phase: turn.phase === 'sending' ? 'processing' : turn.phase,
            stageMessage: turn.stageMessage ?? 'Mensagem recebida',
          }))
          if (res.duplicate) void loadConversation()
        })
        .catch((error: unknown) => {
          failBeforeAck(error instanceof Error ? error.message : String(error))
        })
        .finally(() => {
          inFlightRef.current = false
        })
      return clientMessageId
    },
    [
      api,
      autonomyMode,
      creativeFreedom,
      handleInstructionChange,
      instruction,
      loadConversation,
      onToast,
      projectId,
      resolvedSelection.ready,
      resolvedSelection.reason,
      selectedModel,
      selectedProvider,
      updatePendingTurn,
      voiceDraft,
    ],
  )

  const conversationByVoice = useVoiceConversation({
    // Recolher o painel esconde os controles, então também encerra a conversa.
    scopeKey: `${projectId}:${panelCollapsed}`,
    approvalPending: atlasFlowPlan?.editorProjectId === projectId && atlasFlowPlan.sceneCount > 0,
    send: async (text, audio) => {
      const id = handleSendChatMessage({ text, voiceAudio: audio, spoken: true })
      if (!id) {
        throw new Error(
          resolvedSelection.ready ? 'Aguarde a execução atual terminar e tente de novo.' : resolvedSelection.reason,
        )
      }
      const reply = await new Promise<string>((resolve, reject) => {
        spokenTurnsRef.current.set(id, { resolve, reject })
      })
      const plan = await api.editor.getAtlasFlowPlan?.(projectId).catch(() => null)
      return { text: reply, needsClick: Boolean(plan && plan.sceneCount > 0 && plan.id !== atlasFlowPlan?.id) }
    },
  })

  const handleVoiceStopToEdit = useCallback(async () => {
    const res = await voice.stopAndTranscribe()
    if (!res) return
    handleInstructionChange(composeVoiceAndText(instruction, res.text))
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
    const el = document.getElementById('atlas-director-prompt-textarea')
    if (el instanceof HTMLTextAreaElement) el.focus()
  }, [api, handleInstructionChange, instruction, voice])

  // Recolher o painel esconde os controles da gravação: o áudio vira rascunho e o microfone é liberado.
  useEffect(() => {
    if (panelCollapsed && voice.isRecording) void handleVoiceStopToEdit()
  }, [handleVoiceStopToEdit, panelCollapsed, voice.isRecording])

  const handleVoiceSendDirect = useCallback(async () => {
    const res = await voice.stopAndTranscribe()
    if (!res) return
    const combined = composeVoiceAndText(instruction, res.text)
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
    handleInstructionChange('')
    handleSendChatMessage({ text: combined, voiceAudio: voiceMeta })
  }, [api, handleInstructionChange, handleSendChatMessage, instruction, voice, voiceDraft])

  const clearVoiceDraft = useCallback(() => {
    if (!voiceDraft) return
    const p = voiceDraft.path
    setVoiceDraft(null)
    void api.voice.deleteClip(p).catch(() => undefined)
  }, [api, voiceDraft])

  const handleCancelActiveTurn = useCallback(() => {
    if (!activeTurn || !projectId) return
    // Feedback imediato; o backend confirma com o evento `cancelled`.
    updatePendingTurn(activeTurn.clientMessageId, (turn) => ({ ...turn, stageMessage: 'Interrompendo…' }))
    if (typeof api.editor?.cancelChatTurn === 'function') {
      void api.editor
        .cancelChatTurn(activeTurn.turnId ? { turnId: activeTurn.turnId } : { projectId })
        .then((res) => {
          if (!res.ok) {
            // Turno já terminou no backend ou nunca foi aceito: encerra a bolha localmente.
            updatePendingTurn(activeTurn.clientMessageId, (turn) =>
              isTerminalChatTurnPhase(turn.phase) ? turn : { ...turn, phase: 'cancelled' },
            )
          }
        })
        .catch(() => undefined)
    }
  }, [activeTurn, api, projectId, updatePendingTurn])

  const handleRetryTurn = useCallback(
    (turn: PendingChatTurn) => {
      // Sem ack (nada gravado): reenvia com o mesmo id (deduplicação no backend).
      // Com ack: a mensagem já está no histórico; envia um novo turno com o mesmo texto.
      setPendingTurns((prev) => prev.filter((t) => t.clientMessageId !== turn.clientMessageId))
      handleSendChatMessage({
        text: turn.userText,
        action: turn.action,
        ...(turn.voiceAudio ? { voiceAudio: turn.voiceAudio } : {}),
        ...(turn.turnId ? {} : { retryClientMessageId: turn.clientMessageId }),
      })
    },
    [handleSendChatMessage],
  )

  const usageRows = useMemo(() => summarizeEditorAiUsage((conversation?.messages ?? []).flatMap(m => m.aiUsage ? [m.aiUsage] : [])), [conversation?.messages])
  const displayMessages = useMemo(
    () => mergeConversationWithPendingTurns((conversation?.messages ?? []).slice(-60), pendingTurns),
    [conversation?.messages, pendingTurns],
  )

  // Rolagem automática: acompanha a bolha otimista, as etapas e o texto em streaming.
  const lastDisplayed = displayMessages[displayMessages.length - 1]
  const scrollSignature = `${displayMessages.length}:${lastDisplayed?.text.length ?? 0}:${lastDisplayed?.pending?.phase ?? ''}`
  useEffect(() => {
    const el = conversationScrollRef.current
    if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'end' })
  }, [scrollSignature])

  // Interface de chat agêntico: registro do submit para o envio por Enter (teclado).
  useEffect(() => {
    const w = window as unknown as { __atlasDirectorSubmit?: () => void }
    w.__atlasDirectorSubmit = () => {
      if (!busy && !voice.isActive) handleSendChatMessage()
    }
    return () => {
      delete w.__atlasDirectorSubmit
    }
  }, [busy, handleSendChatMessage, voice.isActive])

  // Integração Criativa com Flow: automático quando autorizado nas permissões; manual (planOnly) quando desligado.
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
  const currentAtlasFlowPlan = atlasFlowPlan?.editorProjectId === projectId ? atlasFlowPlan : null
  const pendingBrollCount = currentAtlasFlowPlan?.sceneCount ?? 0
  const showFlowProgress = !currentAtlasFlowPlan && isFlowActive && activeExpSession.phase !== 'phase_a_planning'
  const brollAction: EditorChatAction = currentAtlasFlowPlan && pendingBrollCount > 0
    ? { kind: 'generate_broll', sessionId: currentAtlasFlowPlan.id }
    : { kind: 'prepare_broll' }
  const brollActionLabel = showFlowProgress
    ? 'Acompanhar Flow'
    : pendingBrollCount > 0
      ? `Gerar ${pendingBrollCount} B-roll${pendingBrollCount === 1 ? '' : 's'}`
      : getEditorChatActionLabel(brollAction, autonomyMode === 'assisted')
  const handleBrollAction = () => {
    if (!showFlowProgress) {
      handleSendChatMessage({ action: brollAction })
      return
    }
    const drawer = advancedSettingsRef.current
    if (!drawer) return
    drawer.open = true
    const progress = expansionStatusRef.current
    progress?.focus({ preventScroll: true })
    progress?.scrollIntoView({ block: 'nearest' })
  }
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

  // Etapa 8B: o resultado da direção é uma MENSAGEM da IA dentro da conversa (rolável, nunca
  // sobreposta ao histórico ou ao compositor). Métricas e logs ficam em detalhes recolhidos.
  const showDirectorResult =
    Boolean(runningOpenEngine || openSession || supervisedSession) && activeTurn?.route !== 'director'
  const directorResultMessage = showDirectorResult ? (
            <div
              data-testid="editor-director-result-message"
              className="mr-auto w-full max-w-[92%] space-y-3 rounded-2xl bg-card px-3.5 py-2.5 text-sm leading-relaxed text-text [@min-width(24rem)]:max-w-[85%]"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted">
                    Atlas AI Director ·{' '}
                    {EDITING_DIRECTOR_PROVIDER_LABELS[
                      supervisedSession?.providerUsed ?? openSession?.providerUsed ?? selectedProvider
                    ] ?? 'IA'}
                  </p>
                  <p className="whitespace-pre-wrap">
                    {runningOpenEngine
                      ? 'Estou editando o videoclipe agora. Pode continuar conversando ou sair desta tela — a edição continua em segundo plano.'
                      : supervisedSession?.status === 'paused' || openSession?.status === 'paused'
                        ? 'Pausei a edição. O que já foi gravado está preservado; posso retomar quando você quiser.'
                        : supervisedSession?.status === 'cancelled' || openSession?.status === 'cancelled'
                          ? 'A edição foi cancelada. O projeto e as mídias anteriores foram preservados.'
                          : supervisedSession?.status === 'failed' || openSession?.status === 'failed'
                            ? 'A edição foi interrompida por um erro. Você pode tentar de novo ou me pedir outra abordagem.'
                            : showFlowProgress
                              ? 'A edição está pronta; ainda estou finalizando as novas cenas no Flow.'
                              : pendingApplyTimeline
                                ? 'A edição está pronta para você revisar antes de aplicar.'
                                : 'Terminei esta edição. Pode pedir ajustes quando quiser.'}
                  </p>
                  {lastError && !runningOpenEngine ? (
                    <p role="alert" className="mt-1 flex items-start gap-1.5 text-xs text-danger">
                      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                      <span className="break-words">{lastError}</span>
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

              {/* Detalhes técnicos recolhidos: progresso, briefing, QC 17, MCP, logs e laboratório */}
              <details
                data-testid="editor-technical-details"
                open={techDetailsOpen}
                onToggle={(e) => setTechDetailsOpen((e.currentTarget as HTMLDetailsElement).open)}
                className="border-t border-border-soft pt-2 text-xs"
              >
                <summary className="cursor-pointer select-none text-[11px] font-medium text-muted transition-colors hover:text-text">
                  Detalhes técnicos
                </summary>
                <div className="mt-2 space-y-3">
              {techDetailsOpen ? (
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
              ) : null}

              {techDetailsOpen && lastLatency ? (
                <p data-testid="editor-chat-latency" className="rounded-xl bg-elevated px-3 py-2 tabular-nums text-muted">
                  Último envio · visível em {lastLatency.paintMs ?? '—'} ms · ack {lastLatency.ackMs ?? '—'} ms
                  {lastLatency.server
                    ? ` · contexto ${lastLatency.server.contextPrepMs ?? '—'} ms · provedor ${lastLatency.server.providerInitMs ?? '—'} ms · 1º conteúdo ${lastLatency.server.firstTokenMs ?? '—'} ms · total ${lastLatency.server.totalMs ?? '—'} ms`
                    : ''}
                </p>
              ) : null}

              {techDetailsOpen && openSession?.instructions?.length ? (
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

              {/* Detalhes técnicos recolhidos (gated por techDetailsOpen) */}
              {openSession && techDetailsOpen ? (
                <div
                  data-testid="editor-technical-details-drawer"
                  className="space-y-3 border-t border-border-soft pt-3 text-xs text-muted"
                >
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
              ) : null}
                </div>
              </details>

              {/* Controles limpos de sessão Flow quando ativa ou com falhas/pausas recuperáveis */}
              {activeExpSession && activeExpSession.phase !== 'phase_a_planning' && (isFlowActive || hasRetryableOrRecoverableFlow) ? (
                <div className="flex flex-wrap items-center gap-2 border-t border-border-soft pt-3">
                  {activeExpSession.phase === 'paused' ||
                  (!isFlowActive && hasRetryableOrRecoverableFlow) ? (
                    <button
                      type="button"
                      disabled={controllingExpansion}
                      onClick={() => void handleControlExpansion(activeExpSession.sessionId, 'resume')}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-on-accent hover:bg-accent-hover disabled:opacity-45"
                    >
                      <Play className="h-3.5 w-3.5" />
                      {activeExpSession.phase === 'cancelled'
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

            </div>
  ) : null



  // Âncora do resultado da direção: logo após a última resposta persistida de um provedor de
  // direção (fica no fluxo da conversa; novas mensagens aparecem depois dele).
  let directorResultAnchorIndex = -1
  for (let i = displayMessages.length - 1; i >= 0; i -= 1) {
    const m = displayMessages[i]!
    if (m.role === 'assistant' && !m.pending && m.mode !== 'consult' && DIRECTOR_PROVIDER_IDS.has(String(m.provider ?? ''))) {
      directorResultAnchorIndex = i
      break
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-sidebar" data-testid="editor-ai-director-panel">
      {/* Cabeçalho compacto (Consolidação 8A): título, seletor compacto de provedor e ações discretas */}
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-border-soft px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <Clapperboard className="h-4 w-4 shrink-0 text-muted" />
          <h2 className="truncate text-sm font-semibold tracking-tight text-text">
            ATLAS AI DIRECTOR
          </h2>
          {/* Seletor compacto de provedor (um clique abre a lista; padrão fechado) */}
          <div className="relative shrink-0">
            <button
              type="button"
              data-testid="editor-provider-picker"
              onClick={() => setProviderPickerOpen((prev) => !prev)}
              className="flex items-center gap-1 rounded-full border border-border-soft bg-card px-2.5 py-1 text-xs font-medium text-text transition-colors hover:border-border hover:bg-hover"
              title="Trocar de provedor"
            >
              <span
                className={cn(
                  'h-1.5 w-1.5 rounded-full',
                  selectedProvider === 'manual'
                    ? 'bg-muted'
                    : readiness[selectedProvider]?.ready
                      ? 'bg-success'
                      : 'bg-caution',
                )}
              />
              {selectedProviderShortName}
              <ChevronDown className="h-3 w-3 text-muted" />
            </button>
            {providerPickerOpen ? (
              <div
                data-testid="editor-provider-picker-menu"
                className="absolute left-0 top-full z-30 mt-1 w-52 rounded-xl border border-border-soft bg-card p-1 shadow-lg"
              >
                {PROVIDER_CARDS.map((card) => {
                  const active = selectedProvider === card.id
                  const isLocal = card.id === 'manual'
                  const isReady = isLocal || (card.id !== 'manual' && Boolean(readiness[card.id]?.ready))
                  return (
                    <button
                      key={card.id}
                      type="button"
                      data-testid={`editor-ai-provider-${card.id}`}
                      onClick={() => {
                        handleSelectProvider(card.id)
                        setProviderPickerOpen(false)
                      }}
                      className={cn(
                        'flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors',
                        active ? 'bg-accent-subtle/60 text-text' : 'text-muted hover:bg-hover hover:text-text',
                      )}
                    >
                      <span className="truncate font-medium">{card.shortLabel}</span>
                      <span
                        className={cn(
                          'h-1.5 w-1.5 shrink-0 rounded-full',
                          isLocal ? 'bg-muted' : isReady ? 'bg-success' : 'bg-caution',
                        )}
                      />
                    </button>
                  )
                })}
              </div>
            ) : null}
          </div>
          {/* Indicador discreto de atividade */}
          {(sendingChat || runningOpenEngine || supervisedRunning) ? (
            <span
              data-testid="editor-activity-indicator"
              className="flex min-w-0 max-w-[14rem] items-center gap-1 text-xs text-muted"
            >
              <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
              <span className="truncate">
                {activeTurn
                  ? activeTurn.phase === 'sending'
                    ? 'Enviando…'
                    : activeTurn.stage === 'executing_tools' && activeTurn.stageMessage
                      ? activeTurn.stageMessage
                      : activeTurn.phase === 'streaming'
                        ? 'Respondendo…'
                        : 'Pensando…'
                  : `Dirigindo com ${selectedProviderShortName}…`}
              </span>
            </span>
          ) : null}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label="Detalhes técnicos da sessão"
            title="Detalhes técnicos"
            onClick={() => setTechDetailsOpen((prev) => !prev)}
            className="flex h-8 w-8 items-center justify-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-text"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </button>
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
              : pendingBrollCount > 0
                ? `${pendingBrollCount} B-rolls aguardando geração`
                : showFlowProgress
                  ? `Flow · ${activeExpansionSummary.approvedCount} de ${activeExpansionSummary.plannedCount} cenas aprovadas`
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
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Aviso discreto apenas quando houver imagens provisórias prontas para virar vídeo */}
          {upgradeableImagesCount > 0 ? (
            <div className="mx-4 mt-3 flex shrink-0 items-center justify-between gap-2 rounded-xl border border-border-soft bg-card px-3 py-2">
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
                className="shrink-0 rounded-lg bg-elevated px-2.5 py-1 text-xs font-semibold text-text transition-colors hover:bg-hover disabled:opacity-45"
              >
                Trocar agora
              </button>
            </div>
          ) : null}

          {/* Aviso discreto do modo grátis com cota restante */}
          {isFreeEditingDirectorProvider(selectedProvider) && resolvedSelection.ready ? (
            <div
              data-testid="editor-free-mode-banner"
              className="mx-4 mt-3 flex shrink-0 items-center justify-between gap-2 rounded-xl border border-border-soft bg-elevated/60 px-3 py-1.5 text-xs text-muted"
            >
              <span className="truncate">
                {resolvedSelection.reason} · 1 pedido por vez com todas as ferramentas
              </span>
            </div>
          ) : null}

          {/* Aviso honesto de provedor indisponível (recolhido ao mínimo; nunca troca silenciosa) */}
          {!resolvedSelection.ready ? (
            <div
              data-testid="editor-ai-provider-offline-warning"
              className="mx-4 mt-3 flex shrink-0 items-start gap-2 rounded-xl border border-warning/35 bg-warning-subtle/50 px-3 py-2 text-xs text-text"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
              <div className="min-w-0 space-y-0.5">
                <p className="font-semibold">
                  {EDITING_DIRECTOR_PROVIDER_LABELS[selectedProvider]} indisponível
                </p>
                <p className="truncate text-muted">{resolvedSelection.reason}</p>
              </div>
              <button
                type="button"
                onClick={onOpenSettings}
                className="ml-auto shrink-0 rounded-lg border border-border-strong bg-elevated px-2 py-1 text-xs font-semibold text-text hover:bg-hover"
              >
                Configurar
              </button>
            </div>
          ) : null}

          {/* Conversa ocupando toda a área disponível (estilo ChatGPT/Claude Code) */}
          <div
            data-testid="editor-conversation-history"
            className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain px-4 py-4"
          >
            {usageRows.length > 0 ? (
              <details className="rounded-lg border border-border-soft px-3 py-2 text-xs text-muted">
                <summary className="cursor-pointer font-medium text-text">Consumo de IA neste projeto</summary>
                <div className="mt-2 space-y-1.5">
                  {usageRows.map(row => (
                    <div key={row.provider}>
                      <span className="font-medium capitalize">{row.provider}</span> · {row.sessions} sessão(ões) · {row.reported > 0 ? `${row.tokens.toLocaleString('pt-BR')} tokens informados` : 'tokens não informados'}
                      {row.reported < row.sessions ? ` (${row.sessions - row.reported} sem total informado)` : ''}
                    </div>
                  ))}
                  <p className="text-[11px]">Somente sessões no histórico salvo. Totais parciais não representam o saldo da conta.</p>
                </div>
              </details>
            ) : null}
            {displayMessages.length === 0 && !directorResultMessage ? (
              <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
                <Clapperboard className="h-6 w-6 text-muted" />
                <p className="max-w-xs text-xs leading-relaxed text-muted">
                  Converse naturalmente: peça uma opinião, descreva a direção desejada, crie um
                  recurso original, peça cenas no Flow ou revise a edição. A ferramenta certa é
                  decidida pelo seu pedido.
                </p>
              </div>
            ) : null}
            {displayMessages.map((msg, index) => {
              const pendingTurn = msg.pending
                ? pendingTurns.find((turn) => turn.clientMessageId === msg.pending?.clientMessageId) ?? null
                : null
              return (
                <Fragment key={msg.key}>
                  <ChatMessageBubble
                    message={msg}
                    providerLabel={selectedProviderShortName}
                    onRetry={pendingTurn && msg.pending?.phase === 'error' ? () => handleRetryTurn(pendingTurn) : null}
                  />
                  {index === directorResultAnchorIndex ? directorResultMessage : null}
                </Fragment>
              )
            })}
            {directorResultAnchorIndex < 0 ? directorResultMessage : null}
            <div ref={conversationScrollRef} />
          </div>

          {/* Compositor de mensagens: container query (@container) adapta à largura REAL do
              painel lateral, não à resolução da janela. Textarea autoexpansível + barra de
              ferramentas abaixo do texto; botão de envio vira botão de interrupção em execução. */}
          <div
            data-testid="editor-chat-composer"
            className="@container shrink-0 border-t border-border-soft bg-sidebar px-3 py-2.5"
          >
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
                  disabled={busy || sendingChat}
                  onRemove={clearVoiceDraft}
                />
              </div>
            ) : null}
            {voice.isActive ? (
              <div className="mb-2">
                <VoiceRecordingBar
                  status={voice.status}
                  elapsedSec={voice.elapsedSec}
                  levels={voice.levels}
                  compact
                  canSendDirect={!busy && resolvedSelection.ready && !activeTurn && !supervisedRunning}
                  onCancel={voice.cancelRecording}
                  onStopToEdit={() => void handleVoiceStopToEdit()}
                  onSendDirect={() => void handleVoiceSendDirect()}
                />
              </div>
            ) : null}
            {conversationByVoice.isActive ? (
              <div className="mb-2">
                <VoiceConversationPanel conversation={conversationByVoice} />
              </div>
            ) : null}
            <textarea
              id="atlas-director-prompt-textarea"
              value={instruction}
              onChange={(e) => handleInstructionChange(e.target.value)}
              onKeyDown={handlePromptKeyDown}
              data-testid="editor-ai-instruction-input"
              placeholder="Escreva ou grave um áudio… Enter envia · Shift+Enter quebra linha."
              rows={promptExpanded ? 6 : 2}
              className="max-h-56 min-h-[52px] w-full resize-none rounded-xl border border-border bg-input px-3 py-2 text-sm leading-relaxed text-text outline-none transition-colors placeholder:text-muted-2 focus:border-accent"
            />
            {currentAtlasFlowPlan && (
              <details className="mt-2 rounded-lg border border-border bg-surface px-3 py-2 text-xs">
                <summary className="cursor-pointer font-semibold text-text">
                  Plano Atlas Flow · {pendingBrollCount} cena(s) · aguardando geração
                </summary>
                <div className="mt-2 max-h-52 space-y-2 overflow-y-auto">
                  {currentAtlasFlowPlan.scenes.map((scene, index) => (
                    <div key={index} className="space-y-1 border-t border-border-soft pt-2">
                      <p className="font-semibold text-text">Cena {index + 1}{scene.startSec != null ? ` · ${scene.startSec.toFixed(1)}s` : ''}</p>
                      <p className="text-muted">Referências: {scene.references.map(r => r.name).join(', ') || 'Nenhuma (local independente)'}</p>
                      <p className="whitespace-pre-wrap text-muted">{scene.imagePrompt}{scene.imagePrompt && scene.videoPrompt ? '\n' : ''}{scene.videoPrompt}</p>
                    </div>
                  ))}
                </div>
              </details>
            )}
            <div className="mt-1.5 flex items-center justify-between gap-2">
              <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                <button
                  type="button"
                  data-testid="editor-flow-broll-action"
                  onClick={handleBrollAction}
                  disabled={
                    !showFlowProgress &&
                    (busy || sendingChat || runningOpenEngine || supervisedRunning || controllingExpansion ||
                      (brollAction.kind === 'prepare_broll' && (selectedProvider === 'manual' || !resolvedSelection.ready)))
                  }
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-semibold text-text transition-colors hover:bg-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent disabled:opacity-45"
                >
                  <Film aria-hidden="true" className="h-4 w-4 shrink-0" />
                  {brollActionLabel}
                </button>
                {conversation && conversation.messages.length > 0 ? (
                  <button
                    type="button"
                    data-testid="editor-clear-conversation"
                    onClick={() => void handleClearConversation()}
                    className="hidden shrink-0 text-[11px] font-medium text-muted transition-colors hover:text-danger [@min-width(20rem)]:block"
                    title="Reiniciar a conversa desta produção"
                  >
                    Reiniciar conversa
                  </button>
                ) : null}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                {!activeTurn && !supervisedRunning && !voice.isActive && !conversationByVoice.isActive ? (
                  <>
                    <VoiceRecordButton
                      size="icon"
                      disabled={busy || !resolvedSelection.ready}
                      onClick={() => void voice.startRecording()}
                    />
                    <VoiceConversationButton
                      conversation={conversationByVoice}
                      disabled={busy || !resolvedSelection.ready}
                    />
                  </>
                ) : null}
                {activeTurn || supervisedRunning ? (
                  <button
                    type="button"
                    data-testid="editor-director-stop-btn"
                    disabled={controllingDirectorSession}
                    onClick={() =>
                      activeTurn ? handleCancelActiveTurn() : void handleControlDirectorSession('cancel')
                    }
                    className="flex h-9 items-center justify-center gap-1.5 rounded-full border border-danger/50 bg-danger-subtle px-3 text-sm font-semibold text-danger transition-colors hover:brightness-110 disabled:opacity-45"
                    title="Interromper a execução atual com segurança"
                  >
                    <Square className="h-3.5 w-3.5" />
                    <span className="hidden [@min-width(20rem)]:inline">Interromper</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    data-testid="editor-run-open-creative-director"
                    disabled={busy || voice.isActive || !resolvedSelection.ready || !instruction.trim()}
                    onClick={() => handleSendChatMessage()}
                    className="flex h-9 items-center justify-center gap-1.5 rounded-full bg-accent px-4 text-sm font-semibold text-on-accent transition-colors hover:bg-accent-hover disabled:cursor-default disabled:opacity-45"
                    title="Enviar mensagem"
                  >
                    <Sparkles className="h-4 w-4" />
                    <span className="hidden [@min-width(20rem)]:inline">Enviar</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Permissões e configurações avançadas (sempre recolhido; abre sob demanda) */}
          <details
            ref={advancedSettingsRef}
            data-testid="editor-advanced-settings-drawer"
            className="shrink-0 border-t border-border-soft bg-card/70 open:min-h-0 open:max-h-[70%] open:shrink open:overflow-y-auto open:overscroll-contain"
          >
            <summary className="sticky top-0 z-10 flex cursor-pointer items-center justify-between gap-2 bg-card px-4 py-2 text-xs font-semibold text-muted transition-colors hover:text-text">
              <span className="inline-flex items-center gap-2">
                <SlidersHorizontal className="h-3.5 w-3.5 text-muted" />
                Permissões e configurações avançadas
              </span>
            </summary>

            <div className="space-y-4 border-t border-border-soft px-4 pb-4 pt-3">
              {/* Modo de aplicação */}
              <div className="space-y-1.5">
                <span className="block text-xs font-medium text-muted">Sessões automáticas e geração no Flow</span>
                <p className="text-xs text-muted">Os pedidos de edição feitos no chat são aplicados diretamente, independentemente desta configuração.</p>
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
                statusRef={expansionStatusRef}
                permissions={creativeFreedom}
                onChangePermissions={handleChangeCreativeFreedom}
                session={activeExpSession}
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
