import type { EditorAiUsage } from '../../../shared/editor/editorAiUsage'
import type { ProviderTokenUsage } from '../../../shared/agents/providerTokenUsage'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { ensureEditorWatermark } from './editorDeliveryStorage'
import { artistKeyOf, auditProjectUniqueness, readOtherVideos } from './videoUniquenessSource'
import {
  EDITING_DIRECTOR_PROVIDER_LABELS,
  isFreeEditingDirectorProvider,
  normalizeEditingDirectorAutonomyMode,
  normalizeEditingDirectorProvider,
  resolveEditingDirectorSelection,
  sanitizeClaudeDiagnosticText,
  type EditingDirectorAutonomyMode,
  type EditingDirectorProvider,
  type EditingDirectorReadinessMap,
} from '../../../shared/agents/claude'
import {
  applyEditorAiDirectorPlan,
  buildEditorAiDirectorPrompt,
  buildLocalDeterministicAiPlan,
  EDITOR_AI_DIRECTOR_PLAN_SCHEMA,
  parseEditorAiDirectorPlan,
  type EditorAiDirectorMusicContext,
  type EditorAiDirectorRequest,
  type EditorAiDirectorResult,
  type EditorAiDirectorSceneContext,
  type EditorUpgradeFramesResult,
} from '../../../shared/editor/aiDirector'
import type { AudiovisualFormatContext } from '../../../shared/creativeEngine/audiovisualFormat'
import type { CreativeToolkitSnapshot } from '../../../shared/creativeEngine/capabilityRegistry'
import { markDirectorTemporalReviewStale } from '../../../shared/creativeEngine/directorTemporalReview'
import {
  isUnsuitableI2vStartFrameReference,
  summarizeExpansionSessionOperationalState,
  type CinematicExpansionSessionState,
} from '../../../shared/creativeEngine/cinematicExpansion'
import {
  DEFAULT_PRODUCTION_CREATIVE_FREEDOM,
  EDITOR_ALWAYS_ON_FREEDOM,
  EDITOR_ALWAYS_ON_PERMISSIONS,
  type DirectorSessionStageId,
  type ProductionCreativeFreedomPermissions,
  type SupervisedDirectorSessionState,
} from '../../../shared/creativeEngine/sessionContracts'
import {
  AgenticEditorSessionSupervisor,
  type SupervisedDirectorControlResult,
  type SupervisedDirectorStartRequest,
  type SupervisedDirectorStartResult,
} from './AgenticEditorSessionSupervisor'
import type { EditorProjectChangedEvent } from '../../../shared/editor/types'
import {
  defaultOpenCreativeEngineOrchestrator,
  mapExpansionSessionToJobRecords,
  type AlternativeSceneTake,
  type CreativeDirectorSessionSnapshot,
  type OpenCreativeEnginePermissions,
} from '../creativeEngine/OpenCreativeEngineOrchestrator'
import { confirmPendingEditorAtlasFlowPlan, getPendingEditorAtlasFlowPlan } from './EditorAtlasFlowService'
import { defaultCinematicExpansionOrchestrator } from '../creativeEngine/CinematicExpansionOrchestrator'
import { defaultStockMediaSecretStore } from '../creativeEngine/stockMediaSecretStore'
import { resolveRunSceneImageModel } from '../../../shared/aiStudio/types'
import {
  resolveProjectVisualReferences,
  type ProjectReferenceResolution,
} from '../../../shared/aiStudio/projectReferenceResolver'
import { persistentProductionQueueStore } from '../aiStudio/PersistentProductionQueueStore'
import {
  autoUpgradeImageClipsToVideos,
  type SceneUpgradeHint,
} from '../../../shared/editor/autoVideoUpgrade'
import { computeAiClipFingerprint } from '../../../shared/editor/progressiveEdit'
import {
  buildConversationContextBlock,
  newConversationMessage,
  suggestConversationMode,
  type EditorConversation,
  type EditorConversationMode,
} from '../../../shared/editor/editorConversation'
import { sanitizeVoiceAudioMeta, type VoiceAudioMeta } from '../../../shared/voice/voiceInput'
import { isSpokenApproval } from '../../../shared/voice/voiceConversation'
import { isVoiceNotePath } from '../audio/VoiceTranscriptionService'
import type { EditorClip, EditorProject } from '../../../shared/editor/types'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { channelRepository } from '../../repositories/channelRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { CinematicMemoryStore } from '../creativeEngine/CinematicMemoryStore'
import type { ArtistRepetitionDiagnosis } from '../../../shared/creativeEngine/cinematicMemory'
import { settingsRepository } from '../../repositories/settingsRepository'
import { editorRoot, enqueueAssetProcessing } from './editorMedia'
import { createScopedEditorMcpSession } from './editorMcpSession'
import {
  defaultEditorConversationStore,
  EditorConversationStore,
} from './EditorConversationStore'
import { dispatchChatVisualRequest, type ChatFlowDispatchResult } from './ChatFlowVisualGenerator'
import { getEditorMusicalMap } from './editorMusicalMap'
import { createCreativeExtensionFromChat, type CreativeExtensionRequest, type CreativeExtensionResult } from './ChatCreativeExtensionGenerator'
import { reviewTimelineFromChat, type ChatReviewResult } from './ChatReviewEngine'
import {
  buildAgenticChatPrompt,
  buildCompactEditContext,
  compactStagedAgenticContext,
  type EditorStageContext,
  describeMcpToolActivity,
  isStandaloneEditorLightRequest,
  resolveAgenticContextScopes,
  type AgenticChatContextScope,
  type AgenticChatOnDemandContext,
} from '../../../shared/editor/agenticChatContext'
import { mediaTimelineDuration, timelineDuration } from '../../../shared/editor/timelineOps'
import { decideChatToolIntent, type ChatToolIntent } from '../../../shared/editor/chatIntent'
import {
  buildParametricCompositionHtml,
  inferCreativeExtensionKind,
} from '../../../shared/creativeEngine/parametricComposition'
import { OPEN_CREATIVE_DIRECTOR_RESPONSE_SCHEMA } from '../../../shared/creativeEngine/montageLabAndDirector'
import type { AntigravityService } from '../antigravity/AntigravityService'
import type { AiModelsHub } from '../aiModels/AiModelsHub'
import type { ClaudeService } from '../claude/ClaudeService'
import type { CodexService } from '../codex/CodexService'
import { runFreeModelsEditorTurn } from './FreeModelsEditorAgent'
import {
  resolveEffectiveStageDirector,
} from '../../../shared/aiStudio/productionDirectorConfig'
import { logger } from '../logging/logger'
import {
  confirmsFlowGeneration,
  MAX_UNCONFIRMED_FLOW_SCENES,
  statesSceneAmount,
  wantsFlowGeneration,
} from '../../../shared/editor/flowGenerationRequest'
import {
  buildLightweightConversationPrompt,
  getEditorChatActionLabel,
  summarizeTimelineForConversation,
  type ActiveChatTurnSnapshot,
  type ChatTurnEvent,
  type ChatTurnRoute,
  type ChatTurnStartRequest,
  type ChatTurnStartResult,
} from '../../../shared/editor/editorChatTurn'
import {
  isStagedEditResumeRequest,
  isWholeClipEditRequest,
  STAGED_EDIT_INITIAL_SNAPSHOT_LABEL,
} from '../../../shared/editor/stagedEdit'
import {
  buildProductionDossier,
  linkFlowProjectFromChat,
  resolveLinkedProductionRun,
} from '../aiStudio/productionDossier'
import { StagedEditJobStore } from './StagedEditJobStore'
import { prepareEditorNeuralContext, recordNeuralContextUsage } from '../neural/NeuralRetrievalService'
import { createContinuityRecorder, neuralResumeBlockReason } from '../neural/NeuralContinuityService'
import { runStagedEdit, type StagedEditRunInput, type StagedEditRunnerDeps } from './stagedEditRunner'
import { EditorChatTurnManager, type ChatTurnExecutionContext, type ChatTurnOutcome } from './EditorChatTurnManager'

export interface EditorAiDirectorDeps {
  claudeService?: Pick<ClaudeService, 'getStatus' | 'healthCheck' | 'runAuthorizedPrompt'> | null
  codexService?: (Pick<CodexService, 'getStatus' | 'runChatPrompt'> & {
    healthCheck?: CodexService['healthCheck']
  }) | null
  antigravityService?: (Pick<AntigravityService, 'getStatus' | 'runMediaStructuredPrompt'> & {
    healthCheck?: AntigravityService['healthCheck']
    runAiStudioStructuredStep?: AntigravityService['runAiStudioStructuredStep']
    runAgenticChatTurn?: AntigravityService['runAgenticChatTurn']
  }) | null
  aiModelsHub?: Pick<AiModelsHub, 'getSnapshot' | 'getEditorReadiness' | 'completeChat' | 'completeChatWithFailover'> | null
}

/**
 * Coleta dicas de `syncOffsetSec` / `sceneId` da produção AI Studio vinculada (quando houver),
 * sem jamais falhar caso o projeto do Editor seja independente.
 */
export function buildSceneHintsForEditorProject(project: EditorProject): Map<string, SceneUpgradeHint> {
  const hints = new Map<string, SceneUpgradeHint>()
  try {
    const run = resolveLinkedProductionRun(project)
    if (!run) return hints

    const scenes = aiStudioRepository.listStoryboardScenes(run.id, run.ownerUserId)
    for (const sc of scenes) {
      const attrs = (sc.attributes ?? {}) as Record<string, unknown>
      const sceneId = String(attrs.sceneId || `S${String(sc.sceneNumber).padStart(2, '0')}`).trim()
      const key = sceneId.toUpperCase()
      const hint: SceneUpgradeHint = {
        runId: run.id,
        sceneId,
        sceneNumber: sc.sceneNumber,
        syncOffsetSec: sc.sceneKind === 'broll' ? 0 : Math.max(0, sc.syncOffsetSec || 0),
        expectedDurationSec: Math.max(0.1, sc.editEndSec - sc.editStartSec),
      }
      hints.set(key, hint)
      hints.set(`#${sc.sceneNumber < 100 ? String(sc.sceneNumber).padStart(2, '0') : sc.sceneNumber}`, hint)
    }
  } catch {
    /* projeto independente ou banco sem tabelas AI Studio preenchidas */
  }
  return hints
}

/**
 * Coleta o contexto musical, criativo, de Bíblia Visual e de cenas do storyboard vinculado
 * para que o Diretor IA edite com visão completa do videoclipe (seções, emoção, letra, gênero e paleta).
 */
export function buildMusicContextForEditorProject(project: EditorProject): EditorAiDirectorMusicContext {
  const context: EditorAiDirectorMusicContext = {
    musicName: project.musicName ?? project.name,
    // O nome do canal só é preenchido na resposta IPC; o projeto lido do banco traz apenas o id.
    artistName: project.channelName ?? (project.channelId ? channelRepository.get(project.channelId)?.name?.trim() || null : null),
    sceneByKey: {},
  }
  try {
    const run = resolveLinkedProductionRun(project)
    if (!run) return context

    context.genreOrStyle = run.sunoStyle || null
    context.audiovisualSelection = {
      requestedFormat: run.requestedFormat,
      presentationStyle: run.productionConfig?.presentationStyle,
      editorialFormat: run.productionConfig?.editorialFormat,
      productionNotes: run.userCreativeNotes,
    }

    if (typeof aiStudioRepository.listConcepts === 'function') {
      const concepts = aiStudioRepository.listConcepts(run.id)
      const selected =
        (run.approvedConceptId ? concepts.find((c) => c.id === run.approvedConceptId) : null) ??
        concepts[0] ??
        null
      if (selected) {
        if (selected.id === run.approvedConceptId || selected.status === 'approved') {
          context.audiovisualSelection.approvedConceptFormat = selected.format
        }
        context.conceptTitle = selected.title
        context.conceptSummary = [selected.cinematographyLanguage, selected.editingStrategy, selected.summaryScript]
          .filter((s) => typeof s === 'string' && s.trim())
          .join(' | ')
      }
    }

    if (typeof aiStudioRepository.getLatestVisualBible === 'function') {
      const bible = aiStudioRepository.getLatestVisualBible(run.id)
      if (bible) {
        const paletteParts = [
          ...(Array.isArray(bible.materialsAndPalette) ? bible.materialsAndPalette.slice(0, 4) : []),
          bible.lightingDirection,
        ].filter((s) => typeof s === 'string' && s.trim())
        if (paletteParts.length > 0) {
          context.visualPalette = paletteParts.join(' · ')
        }
        if (!context.conceptSummary && bible.visualConceptSummary) {
          context.conceptSummary = bible.visualConceptSummary
        }
      }
    }

    if (typeof aiStudioRepository.listStoryboardScenes === 'function') {
      const scenes = aiStudioRepository.listStoryboardScenes(run.id, run.ownerUserId)
      const sceneByKey: Record<string, EditorAiDirectorSceneContext> = {}
      for (const sc of scenes) {
        const attrs = (sc.attributes ?? {}) as Record<string, unknown>
        const sceneId = String(attrs.sceneId || `S${String(sc.sceneNumber).padStart(2, '0')}`).trim()
        const sceneKind: 'vocal' | 'instrumental' | 'broll' =
          sc.sceneKind === 'broll'
            ? 'broll'
            : sc.requiresLipSync === false
              ? 'instrumental'
              : 'vocal'
        const meta: EditorAiDirectorSceneContext = {
          sceneNumber: sc.sceneNumber,
          sceneId,
          sceneKind,
          musicalSection: typeof attrs.musicalSection === 'string' ? attrs.musicalSection : null,
          emotionalIntensity: typeof attrs.emotionalIntensity === 'string' ? attrs.emotionalIntensity : null,
          framing: typeof attrs.framing === 'string' ? attrs.framing : null,
          cameraMotion: typeof attrs.cameraMotion === 'string' ? attrs.cameraMotion : null,
          lyricsExcerpt:
            typeof attrs.lyricsExcerpt === 'string' && attrs.lyricsExcerpt.trim()
              ? attrs.lyricsExcerpt
              : typeof attrs.lyricLine === 'string' && attrs.lyricLine.trim()
                ? attrs.lyricLine
                : typeof attrs.lyrics === 'string' && attrs.lyrics.trim()
                  ? attrs.lyrics
                  : null,
          editorialTransitionNote:
            typeof attrs.editorialTransitionNote === 'string' ? attrs.editorialTransitionNote : null,
        }
        sceneByKey[sceneId.toUpperCase()] = meta
        sceneByKey[`#${String(sc.sceneNumber).padStart(2, '0')}`] = meta
        sceneByKey[`#${sc.sceneNumber}`] = meta
      }
      context.sceneByKey = sceneByKey
    }
  } catch {
    /* projeto independente ou tabelas opcionais ausentes */
  }
  return context
}

/**
 * Resolve a execução AI Studio vinculada a um projeto do Editor (Fase 02).
 * Critérios em ordem de precedência: vínculo explícito (`project.aiStudioRunId`) →
 * run cujo `editorProjectId` aponta para este projeto → run do projeto de música vinculado.
 * Nunca mistura grafos de outra produção: retorna no máximo um run.
 */
export function resolveLinkedAiStudioRunForEditorProject(project: EditorProject): {
  runId: string
  ownerUserId: string
} | null {
  try {
    const run = resolveLinkedProductionRun(project)
    if (!run) return null
    return { runId: run.id, ownerUserId: run.ownerUserId || 'local_default' }
  } catch {
    return null
  }
}

/**
 * Fase 02 — Recuperação automática de referências visuais ao abrir uma produção no editor.
 * Resolve Cantor/CharacterSheet, Banda/BandSheet, Cenário, Microfone e Master Reference a partir do
 * grafo de dependências visuais da produção vinculada (somente leitura; nunca duplica nem substitui
 * aprovações). Retorna `null` quando não há produção vinculada ou o banco está indisponível.
 */
export function resolveEditorProjectReferences(project: EditorProject): ProjectReferenceResolution | null {
  const linked = resolveLinkedAiStudioRunForEditorProject(project)
  if (!linked) return null
  try {
    if (typeof aiStudioRepository.getVisualDependencyGraph !== 'function') return null
    const graphWrap = aiStudioRepository.getVisualDependencyGraph(linked.runId, linked.ownerUserId)
    if (!graphWrap?.graph) return null
    return resolveProjectVisualReferences({
      projectId: project.id,
      runId: linked.runId,
      graph: graphWrap.graph,
      probe: (absolutePath) => {
        try {
          const st = fs.statSync(absolutePath)
          if (!st.isFile()) return { status: 'missing', sha256: null, size: null }
          return { status: 'present', sha256: null, size: st.size }
        } catch {
          return { status: 'missing', sha256: null, size: null }
        }
      },
      maxScenarioPerspectives: 4,
    })
  } catch {
    return null
  }
}

/**
 * Executa a troca automática local de imagens provisórias (`Frame Real`) por vídeos reais
 * já presentes na biblioteca do projeto do Editor (0 créditos de IA).
 */
export function upgradeProjectFrameImagesToVideos(
  projectId: string,
  opts: { persist?: boolean; timelineOverride?: EditorProject['timeline'] } = {},
): EditorUpgradeFramesResult | null {
  const project = editorRepository.getProject(projectId)
  if (!project) return null
  const assets = editorRepository.listAssets(project.id)
  const baseTimeline = opts.timelineOverride ?? project.timeline
  const sceneHints = buildSceneHintsForEditorProject(project)
  const upgraded = autoUpgradeImageClipsToVideos(baseTimeline, assets, { sceneHints })

  if (upgraded.upgradedCount > 0 && opts.persist !== false) {
    editorRepository.updateProject(project.id, { timeline: upgraded.timeline })
    logger.info('editor.auto_upgrade_images_to_videos', {
      projectId: project.id,
      upgradedCount: upgraded.upgradedCount,
      scenes: upgraded.upgraded.map((u) => u.sceneKey),
    })
  }

  return {
    upgradedCount: upgraded.upgradedCount,
    upgraded: upgraded.upgraded.map((u) => ({
      clipId: u.clipId,
      sceneKey: u.sceneKey,
      previousAssetName: u.previousAssetName,
      nextAssetName: u.nextAssetName,
    })),
    timeline: upgraded.timeline,
  }
}

const LIGHTWEIGHT_CONVERSATION_SCHEMA = {
  type: 'object',
  properties: { reply: { type: 'string' } },
  required: ['reply'],
  additionalProperties: false,
} as const

/** Etapa 8B: diretório isolado (sem arquivos do usuário) para a rota conversacional leve. */
function lightweightConversationWorkdir(): string {
  const dir = path.join(os.tmpdir(), 'atlas-editor-chat-light')
  try {
    fs.mkdirSync(dir, { recursive: true })
  } catch {
    /* melhor esforço */
  }
  return dir
}

/** Etapa 8B: configuração MCP vazia (`--strict-mcp-config`) para não iniciar servidores do usuário. */
function lightweightEmptyMcpConfigPath(): string {
  const file = path.join(lightweightConversationWorkdir(), 'empty-mcp.json')
  try {
    if (!fs.existsSync(file)) fs.writeFileSync(file, JSON.stringify({ mcpServers: {} }), 'utf8')
  } catch {
    /* melhor esforço */
  }
  return file
}

/** Etapa 8B: correlação de gravação quando a ferramenta roda dentro de um turno de chat. */
export interface ChatTurnRecordingOptions {
  turnId?: string | null
  /** A mensagem do usuário já foi gravada no ack do turno (evita duplicar). */
  userAlreadyRecorded?: boolean
}

/** Resultado do envio unificado do chat agêntico do Atlas AI Director. */
export interface ChatSendResult {
  ok?: boolean
  turnId?: string
  providerUsed?: EditingDirectorProvider | null
  modelUsed?: string | null
  mode?: EditorConversationMode
  intent: ChatToolIntent
  scopes?: AgenticChatContextScope[]
  replyText?: string
  cancelled?: boolean
  timelineMutated?: boolean
  toolsInvoked?: Array<{
    toolName: string
    status: 'ok' | 'error'
    durationMs?: number
    summary?: string
  }>
  error?: string | null
  director?: { ok: boolean; error: string | null; appliedToProject: boolean }
  review?: ChatReviewResult
  creative?: CreativeExtensionResult
  flow?: ChatFlowDispatchResult
}

// Na edição, o Claude trabalha no esforço máximo; sem `--effort` o CLI usa `medium`.
const EDITOR_CLAUDE_EFFORT = 'max'

export class EditorAiDirectorService {
  private readonly deps: EditorAiDirectorDeps
  private readonly supervisor: AgenticEditorSessionSupervisor
  private readonly conversationStore: EditorConversationStore
  private onProjectChangedCallback?: (event: EditorProjectChangedEvent) => void
  private chatTurnListener: ((event: ChatTurnEvent) => void) | null = null
  private readonly chatTurns: EditorChatTurnManager
  private readonly stagedEditStore = new StagedEditJobStore()

  constructor(deps: EditorAiDirectorDeps, conversationStore?: EditorConversationStore) {
    this.deps = deps
    this.conversationStore = conversationStore ?? defaultEditorConversationStore
    this.chatTurns = new EditorChatTurnManager({
      emit: (event) => this.chatTurnListener?.(event),
      // `firstTokenMs` vira `firstContentMs` no log: o logger redige chaves contendo "token".
      onLatency: ({ firstTokenMs, ...metrics }) =>
        logger.info('editor.chat_turn.latency', { ...metrics, firstContentMs: firstTokenMs }),
    })
    this.supervisor = new AgenticEditorSessionSupervisor(
      (req, hooks) =>
        this.runOpenCreativeDirector({
          ...req,
          signal: hooks.signal,
          resumeSessionId: hooks.resumeSessionId,
          timeoutMs: hooks.timeoutMs,
          onStageUpdate: hooks.reportStage,
          onExternalSessionId: hooks.reportExternalSessionId,
          onProjectChanged: hooks.reportProjectChanged,
        }),
      {
        onProjectChanged: (ev) => this.onProjectChangedCallback?.(ev),
      },
    )
  }

  setSessionListeners(listeners: {
    onDirectorSessionChanged?: (state: SupervisedDirectorSessionState) => void
    onProjectChanged?: (event: EditorProjectChangedEvent) => void
  }): void {
    if (listeners.onProjectChanged) {
      this.onProjectChangedCallback = listeners.onProjectChanged
    }
    this.supervisor.setListeners({
      onSessionChanged: listeners.onDirectorSessionChanged,
      onProjectChanged: listeners.onProjectChanged,
    })
  }

  getSupervisor(): AgenticEditorSessionSupervisor {
    return this.supervisor
  }

  /** Conversational Engine: histórico persistente de conversa por projeto do editor. */
  getConversation(projectId: string): EditorConversation {
    return this.conversationStore.getConversation(projectId)
  }

  /** Conversational Engine: reinicia a conversa de um projeto (preserva outras produções). */
  clearConversation(projectId: string): EditorConversation {
    return this.conversationStore.clearConversation(projectId)
  }

  /**
   * Conversational Engine: registra a mensagem do usuário e retorna a conversa atualizada.
   * Chamado antes de cada turno para garantir continuidade mesmo se o turno falhar.
   */
  recordUserMessage(input: {
    projectId: string
    text: string
    mode?: EditorConversationMode
    clientMessageId?: string | null
    turnId?: string | null
    toolIntent?: ChatToolIntent | null
    voiceAudio?: VoiceAudioMeta
  }): EditorConversation {
    const mode = input.mode ?? suggestConversationMode(input.text)
    return this.conversationStore.appendMessage(
      input.projectId,
      newConversationMessage({
        role: 'user',
        text: input.text,
        mode,
        clientMessageId: input.clientMessageId ?? null,
        turnId: input.turnId ?? null,
        toolIntent: input.toolIntent,
        ...(input.voiceAudio ? { voiceAudio: input.voiceAudio } : {}),
      }),
    )
  }

  /**
   * Conversational Engine: registra a resposta do assistente (texto ou erro real).
   * `externalConversationId` preserva a continuidade entre turnos e permite troca de provedor.
   */
  recordAssistantMessage(input: {
    projectId: string
    text: string
    provider?: string | null
    mode?: EditorConversationMode
    executionSummary?: string | null
    aiUsage?: EditorAiUsage
    error?: string | null
    externalConversationId?: string | null
    turnId?: string | null
    cancelled?: boolean
    toolIntent?: ChatToolIntent | null
    toolsInvoked?: Array<{
      toolName: string
      status: 'ok' | 'error'
      durationMs?: number
      summary?: string
    }>
  }): EditorConversation {
    if (input.externalConversationId) {
      const conversation = this.conversationStore.getConversation(input.projectId)
      conversation.lastExternalConversationId = input.externalConversationId
      conversation.lastProvider = input.provider ?? conversation.lastProvider
      this.conversationStore.saveConversation(conversation)
    }
    return this.conversationStore.appendMessage(
      input.projectId,
      newConversationMessage({
        role: 'assistant',
        text: input.text,
        provider: input.provider,
        mode: input.mode,
        executionSummary: input.executionSummary,
        aiUsage: input.aiUsage,
        error: input.error,
        turnId: input.turnId ?? null,
        cancelled: input.cancelled === true,
        toolIntent: input.toolIntent,
        toolsInvoked: input.toolsInvoked,
      }),
    )
  }

  /**
   * Integração Criativa com Flow: pedido de criação visual escrito no chat do editor.
   * Interpreta o texto, resolve as referências aprovadas da produção (Fase 02) e despacha
   * para o motor de expansão existente. Registra o resultado no histórico da conversa.
   */
  async generateVisualsFromChat(request: {
    projectId: string
    userText: string
    liveDispatch?: boolean
  }, turn?: ChatTurnRecordingOptions): Promise<ChatFlowDispatchResult> {
    const projectId = String(request.projectId ?? '').trim()
    const freedom = projectId ? this.getProductionCreativeFreedom(projectId) : null
    const effectiveLiveDispatch = request.liveDispatch === true
    const result = await dispatchChatVisualRequest({
      projectId,
      userText: request.userText,
      liveDispatch: effectiveLiveDispatch,
      creativeFreedom: freedom,
    })
    if (projectId) {
      if (!turn?.userAlreadyRecorded) this.recordUserMessage({ projectId, text: request.userText, mode: 'execute' })
      this.recordAssistantMessage({
        projectId,
        turnId: turn?.turnId ?? null,
        text: result.ok
          ? result.planOnly
            ? `Plano salvo no Atlas Flow, sem iniciar geração: ${result.plannedCount} cena(s) (modo manual / sem crédito; clique em "Gerar B-rolls" no painel para gerar). Sessão: ${result.sessionId ?? '—'}. Referências aprovadas: ${result.references.length}.`
            : `Criação visual enviada automaticamente ao Flow: ${result.plannedCount} cena(s) enfileirada(s) (modalidade: ${result.modalityPolicy}). Sessão: ${result.sessionId ?? '—'}. Referências aprovadas: ${result.references.length}.`
          : '',
        provider: 'atlas_chat_flow',
        toolIntent: 'flow_visual',
        mode: 'execute',
        executionSummary: result.ok ? undefined : undefined,
        error: result.ok ? null : result.error,
      })
    }
    return result
  }

  /**
   * Creative Extension Engine: cria recurso audiovisual original (animação, título, tipografia,
   * composição, efeito, transição, abertura, encerramento ou créditos) a partir de um pedido
   * declarativo do chat, através do sandbox isolado existente. Registra no histórico da conversa.
   */
  async createCreativeExtension(input: {
    editorProjectId: string
    request: CreativeExtensionRequest
  }, turn?: ChatTurnRecordingOptions): Promise<CreativeExtensionResult> {
    const result = await createCreativeExtensionFromChat({
      editorProjectId: input.editorProjectId,
      request: input.request,
    })
    const projectId = String(input.editorProjectId ?? '').trim()
    if (projectId) {
      if (!turn?.userAlreadyRecorded) {
        this.recordUserMessage({
          projectId,
          text: `[Criação criativa] ${input.request.kind}: ${input.request.title || 'sem título'}`,
          mode: 'execute',
        })
      }
      this.recordAssistantMessage({
        projectId,
        turnId: turn?.turnId ?? null,
        text: result.ok
          ? `Recurso original criado: ${input.request.kind} (${result.compositionId} v${result.version}). Receita reutilizável: ${result.recipeId ?? '—'}. Ativo na biblioteca: ${result.assetId ?? '—'}.`
          : '',
        provider: 'atlas_creative_extension',
        mode: 'execute',
        error: result.ok ? null : result.error,
      })
    }
    return result
  }

  /**
   * Audiovisual Review Engine: analisa, revisa e (quando autorizado) corrige a edição
   * a partir do chat. Reutiliza videoQualityInspectionEngine, FFmpeg, OpenCV e o
   * Open Editing Engine — atividade técnica por trás dos panos, resposta natural.
   */
  async reviewTimelineFromChat(input: {
    projectId: string
    userText: string
    applyCorrections?: boolean
  }, turn?: ChatTurnRecordingOptions): Promise<ChatReviewResult> {
    const result = await reviewTimelineFromChat(input)
    const projectId = String(input.projectId ?? '').trim()
    if (projectId) {
      if (!turn?.userAlreadyRecorded) this.recordUserMessage({ projectId, text: input.userText, mode: 'execute' })
      this.recordAssistantMessage({
        projectId,
        turnId: turn?.turnId ?? null,
        text: result.ok
          ? [
              result.suggestions.length > 0 ? result.suggestions.join(' ') : 'Nenhuma sugestão automática para este pedido.',
              result.comparison
                ? `Comparação: ${result.comparison.beforeClipsCount} → ${result.comparison.afterClipsCount} clipes; ${result.comparison.afterOperationsCount} correção(ões) aplicada(s).`
                : '',
            ]
              .filter(Boolean)
              .join('\n')
          : '',
        provider: 'atlas_review_engine',
        mode: 'execute',
        error: result.ok ? null : result.error,
      })
    }
    return result
  }

  /**
   * Extrai o histórico REAL de intenções executadas anteriormente (corrige o `historyHints`
   * anterior que mapeava toda mensagem `execute` para `'timeline_review'`).
   */
  private extractHistoryIntentHints(projectId: string): ChatToolIntent[] {
    if (!projectId) return []
    return this.conversationStore
      .getConversation(projectId)
      .messages.map((m) => m.toolIntent)
      .filter((it): it is ChatToolIntent =>
        it === 'direction' || it === 'creative_resource' || it === 'flow_visual' || it === 'timeline_review',
      )
  }

  /**
   * Envio direto (awaitable) do chat agêntico unificado.
   * Reutiliza exatamente o mesmo motor conversacional conduzido pelo modelo usado em `startChatTurn`
   * (sem roteador rígido para provedores de IA e respeitando o provedor escolhido pelo usuário).
   */
  async sendChatMessage(request: {
    projectId: string
    userText: string
    provider?: EditingDirectorProvider | null
    autonomyMode?: EditingDirectorAutonomyMode | null
    modeOverride?: EditorConversationMode | null
    permissions?: Partial<OpenCreativeEnginePermissions> | null
    applyCorrections?: boolean
    model?: string | null
    clientMessageId?: string | null
    maxToolCalls?: number
    timeoutMs?: number
  }): Promise<ChatSendResult> {
    const projectId = String(request.projectId ?? '').trim()
    const userText = String(request.userText ?? '').trim()
    const turnId = `turn_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
    const clientMessageId = request.clientMessageId?.trim() || `cm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`

    let defaultProviderRaw: unknown = 'antigravity'
    try {
      const cfg = settingsRepository.get()
      defaultProviderRaw = cfg?.defaultEditingDirectorProvider ?? cfg?.defaultAtlasAiProvider ?? 'antigravity'
    } catch {
      defaultProviderRaw = 'antigravity'
    }
    const provider = normalizeEditingDirectorProvider(request.provider ?? defaultProviderRaw, 'manual')
    const autonomyMode = normalizeEditingDirectorAutonomyMode(
      request.autonomyMode,
      provider === 'manual' ? 'manual' : 'autonomous_direction',
    )
    const previousMessages = projectId ? this.conversationStore.getConversation(projectId).messages : []
    const historyHints = this.extractHistoryIntentHints(projectId)
    const auxiliaryIntent = decideChatToolIntent(userText, historyHints)
    const conversationMode: EditorConversationMode =
      request.modeOverride ?? suggestConversationMode(userText)
    const scopes = resolveAgenticContextScopes({
      userText,
      mode: conversationMode,
      recentMessages: previousMessages,
      auxiliaryIntent,
    })

    if (projectId && userText) {
      this.recordUserMessage({
        projectId,
        text: userText,
        mode: conversationMode,
        clientMessageId,
        turnId,
        toolIntent: auxiliaryIntent,
      })
    }

    const controller = new AbortController()
    const noopCtx: ChatTurnExecutionContext = {
      turnId,
      projectId,
      clientMessageId,
      signal: controller.signal,
      stage: () => {},
      delta: () => {},
      mark: () => {},
      setProvider: () => {},
    }

    const startReq: ChatTurnStartRequest = {
      projectId,
      clientMessageId,
      userText,
      provider,
      model: request.model ?? null,
      autonomyMode,
      applyCorrections: request.applyCorrections === true,
      permissions: (request.permissions ?? null) as Record<string, unknown> | null,
    }

    const route = this.resolveChatTurnRoute({
      provider,
      userText,
      conversationMode,
      auxiliaryIntent,
      scopes,
    })

    const outcome = await this.executeChatTurnRoute(route, noopCtx, startReq, userText, {
      conversationMode,
      auxiliaryIntent,
      scopes,
      maxToolCalls: request.maxToolCalls,
      timeoutMs: request.timeoutMs,
    })

    const resultObj = (outcome.result ?? {}) as Record<string, unknown>
    const toolsInvoked = Array.isArray(resultObj.toolsInvoked)
      ? (resultObj.toolsInvoked as ChatSendResult['toolsInvoked'])
      : []
    const timelineMutated = Boolean(resultObj.appliedToProject ?? resultObj.timelineMutated)
    const resolvedIntent = (resultObj.resolvedIntent as ChatToolIntent | undefined) ?? auxiliaryIntent
    const ok = outcome.status === 'completed' || outcome.status === 'cancelled'
    return {
      ok,
      turnId,
      providerUsed: (resultObj.providerUsed as EditingDirectorProvider | null | undefined) ?? provider,
      modelUsed: (resultObj.modelUsed as string | null | undefined) ?? request.model ?? null,
      mode: conversationMode,
      intent: resolvedIntent,
      scopes,
      replyText: outcome.text ?? '',
      ...(outcome.status === 'cancelled' ? { cancelled: true } : {}),
      timelineMutated,
      toolsInvoked,
      error: outcome.status === 'error' ? outcome.error ?? 'Falha ao processar mensagem.' : null,
      director: { ok, error: outcome.status === 'error' ? outcome.error ?? null : null, appliedToProject: timelineMutated },
      ...(resultObj.review ? { review: resultObj.review as ChatReviewResult } : {}),
      ...(resultObj.creative ? { creative: resultObj.creative as CreativeExtensionResult } : {}),
      ...(resultObj.flow ? { flow: resultObj.flow as ChatFlowDispatchResult } : {}),
    }
  }

  /**
   * Decide a rota do turno:
   * - Provedores de IA (`claude`, `codex`, `antigravity`): NUNCA usam roteamento rígido por
   *   palavras-chave para bloquear edição. Só saudações isoladas e inventário simples usam a rota leve; pedidos
   *   ambíguos e respostas contextuais vão para o motor agêntico
   *   unificado (`director` → `runUnifiedAgenticChatTurn`), onde o próprio modelo escolhe e combina
   *   ferramentas MCP sob demanda.
   * - Modo `manual` (local determinístico, sem LLM): usa `auxiliaryIntent` como otimização local.
   */
  private resolveChatTurnRoute(input: {
    provider: EditingDirectorProvider
    userText: string
    conversationMode: EditorConversationMode
    auxiliaryIntent: ChatToolIntent
    scopes: AgenticChatContextScope[]
  }): ChatTurnRoute {
    const isPureLightConsult =
      input.conversationMode === 'consult' &&
      input.scopes.length === 1 &&
      input.scopes[0] === 'chat_light' &&
      isStandaloneEditorLightRequest(input.userText)

    if (input.provider === 'manual') {
      if (input.conversationMode === 'consult') return 'conversation_light'
      if (/\b(desfa[çc]a|desfazer|reverta|reverter|volte\s+atr[áa]s|undo|rollback)\b/i.test(input.userText)) {
        return 'director'
      }
      return input.auxiliaryIntent === 'direction' ? 'director' : input.auxiliaryIntent
    }

    if (isPureLightConsult) return 'conversation_light'
    return 'director'
  }

  /** Etapa 8B: ouvinte dos eventos de ciclo de vida dos turnos de chat (IPC → renderer). */
  setChatTurnListener(listener: ((event: ChatTurnEvent) => void) | null): void {
    this.chatTurnListener = listener
  }

  getActiveChatTurn(projectId: string): ActiveChatTurnSnapshot | null {
    return this.chatTurns.getActiveTurn(String(projectId ?? '').trim())
  }

  cancelChatTurn(input: { projectId?: string; turnId?: string }): { ok: boolean } {
    return { ok: this.chatTurns.cancel(input) }
  }

  /**
   * Etapa 8B + Motor Agêntico Unificado — envio do chat com Optimistic UI.
   *
   * Devolve o ack em milissegundos: valida, deduplica por `clientMessageId`, grava a
   * mensagem do usuário e agenda o turno. Todo o trabalho (contexto sob demanda, provedor,
   * ferramentas MCP conduzidas pelo modelo) roda depois, emitindo eventos `processing` → `streaming` → terminal.
   */
  startChatTurn(request: ChatTurnStartRequest): ChatTurnStartResult {
    const receivedAtMs = performance.now()
    const projectId = String(request?.projectId ?? '').trim()
    const clientMessageId = String(request?.clientMessageId ?? '').trim()
    const action = request?.action?.kind === 'prepare_broll' || request?.action?.kind === 'generate_broll'
      ? request.action
      : undefined
    const userText = action
      ? getEditorChatActionLabel(action, request.autonomyMode === 'assisted')
      : String(request?.userText ?? '')
    const fail = (
      error: string,
      errorCode: NonNullable<ChatTurnStartResult['errorCode']>,
    ): ChatTurnStartResult => ({
      ok: false,
      turnId: null,
      clientMessageId,
      duplicate: false,
      route: null,
      userMessage: null,
      error,
      errorCode,
      ackMs: Math.round(performance.now() - receivedAtMs),
    })
    if (!projectId) return fail('Projeto do Editor não informado.', 'PROJECT_REQUIRED')
    if (!userText.trim() || !clientMessageId) return fail('Mensagem vazia.', 'EMPTY_MESSAGE')

    // Deduplicação: reenvio (duplo clique, Enter repetido, retry após timeout) nunca grava de novo.
    const knownTurnId = this.chatTurns.findTurnIdByClientMessageId(clientMessageId)
    const conversation = this.conversationStore.getConversation(projectId)
    const existingUserMessage = conversation.messages.find((m) => m.clientMessageId === clientMessageId) ?? null
    if (knownTurnId || existingUserMessage) {
      return {
        ok: true,
        turnId: knownTurnId,
        clientMessageId,
        duplicate: true,
        route: null,
        userMessage: existingUserMessage,
        error: null,
        ackMs: Math.round(performance.now() - receivedAtMs),
      }
    }

    const active = this.chatTurns.getActiveTurn(projectId)
    if (active) {
      return fail('Ainda estou respondendo à mensagem anterior. Aguarde ou interrompa a execução atual.', 'TURN_ALREADY_ACTIVE')
    }

    const provider = normalizeEditingDirectorProvider(request.provider, 'manual')
    const historyHints = this.extractHistoryIntentHints(projectId)
    const auxiliaryIntent = action ? 'flow_visual' : decideChatToolIntent(userText, historyHints)
    const mode: EditorConversationMode = action ? 'execute' : suggestConversationMode(userText)
    const scopes: AgenticChatContextScope[] = action ? ['music', 'edit', 'visual_flow'] : resolveAgenticContextScopes({
      userText,
      mode,
      recentMessages: conversation.messages,
      auxiliaryIntent,
    })
    const route = this.resolveChatTurnRoute({
      provider,
      userText,
      conversationMode: mode,
      auxiliaryIntent,
      scopes,
    })

    if (route === 'director' && this.supervisor.getSession(projectId)?.status === 'running') {
      return fail(
        'Há uma sessão de edição em andamento neste projeto. Interrompa-a ou aguarde a conclusão para pedir outra edição.',
        'DIRECTOR_SESSION_ACTIVE',
      )
    }

    const voiceAudio = sanitizeVoiceAudioMeta(request.voiceAudio, isVoiceNotePath)
    const updated = this.recordUserMessage({
      projectId,
      text: userText,
      mode,
      clientMessageId,
      toolIntent: auxiliaryIntent,
      ...(voiceAudio ? { voiceAudio } : {}),
    })
    const userMessage = updated.messages.find((m) => m.clientMessageId === clientMessageId) ?? null

    const turnId = this.chatTurns.start({
      projectId,
      clientMessageId,
      userText,
      action,
      route,
      receivedAtMs,
      clientSentAtEpochMs: request.clientSentAtEpochMs ?? null,
      execute: (ctx) =>
        this.executeChatTurnRoute(route, ctx, request, userText, {
          conversationMode: mode,
          auxiliaryIntent,
          scopes,
        }),
    })

    return {
      ok: true,
      turnId,
      clientMessageId,
      duplicate: false,
      route,
      userMessage,
      error: null,
      ackMs: Math.round(performance.now() - receivedAtMs),
    }
  }

  private async executeChatTurnRoute(
    route: ChatTurnRoute,
    ctx: ChatTurnExecutionContext,
    request: ChatTurnStartRequest,
    userText: string,
    plan?: {
      conversationMode: EditorConversationMode
      auxiliaryIntent: ChatToolIntent
      scopes: AgenticChatContextScope[]
      maxToolCalls?: number
      timeoutMs?: number
    },
  ): Promise<ChatTurnOutcome> {
    const projectId = ctx.projectId
    const recording: ChatTurnRecordingOptions = { turnId: ctx.turnId, userAlreadyRecorded: true }
    const provider = normalizeEditingDirectorProvider(request.provider, 'manual')
    const conversationMode = plan?.conversationMode ?? suggestConversationMode(userText)
    const auxiliaryIntent = plan?.auxiliaryIntent ?? decideChatToolIntent(userText, this.extractHistoryIntentHints(projectId))
    const scopes =
      plan?.scopes ??
      resolveAgenticContextScopes({
        userText,
        mode: conversationMode,
        recentMessages: this.conversationStore.getConversation(projectId).messages,
        auxiliaryIntent,
      })

    if (request.action?.kind === 'generate_broll') {
      ctx.setProvider('atlas_chat_flow')
      ctx.mark('context_ready')
      ctx.stage('executing_tools', 'Enfileirando B-rolls no Google Flow')
      const result = await this.launchAtlasFlowPlan(projectId, request.action.sessionId)
      this.recordAssistantMessage({
        projectId,
        turnId: ctx.turnId,
        text: result.ok ? result.message : '',
        provider: 'atlas_chat_flow',
        mode: conversationMode,
        toolIntent: 'flow_visual',
        error: result.ok ? null : result.message,
      })
      return result.ok
        ? { status: 'completed', text: result.message }
        : { status: 'error', error: result.message }
    }

    // Link do projeto do Flow enviado no chat: o vínculo é salvo pelo Atlas, sem depender do modelo.
    const linkTarget = editorRepository.getProject(projectId)
    const notice = linkTarget ? linkFlowProjectFromChat(linkTarget, userText) : null
    if (notice && (provider === 'manual' || route === 'conversation_light')) {
      this.recordAssistantMessage({ projectId, turnId: ctx.turnId, text: notice, provider, mode: conversationMode })
      return { status: 'completed', text: notice }
    }

    // Fala não aprova geração: com um plano aguardando, só o clique em "Gerar B-rolls" inicia.
    if (
      this.isSpokenTurnWithPendingPlan(projectId, request) &&
      (confirmsFlowGeneration(userText) || isSpokenApproval(userText))
    ) {
      const text = 'O plano está salvo e nada foi gerado. Por segurança, eu não aprovo por voz: clique em "Gerar B-rolls" para confirmar.'
      this.recordAssistantMessage({ projectId, turnId: ctx.turnId, text, provider, mode: conversationMode })
      return { status: 'completed', text }
    }

    // "Pode gerar": inicia o plano que a conversa acabou de salvar, sem depender do modelo.
    if (!request.action && confirmsFlowGeneration(userText)) {
      const started = await this.startPendingFlowPlan(projectId)
      if (started) {
        this.recordAssistantMessage({
          projectId,
          turnId: ctx.turnId,
          text: started.ok ? started.message : '',
          error: started.ok ? null : started.message,
          provider,
          mode: conversationMode,
          toolIntent: 'flow_visual',
        })
        return started.ok ? { status: 'completed', text: started.message } : { status: 'error', error: started.message }
      }
    }

    const stagedEdit = request.action ? null : this.resolveStagedEdit({ ctx, request, provider, userText, conversationMode })
    if (stagedEdit && provider !== 'manual') {
      return this.runStagedEditTurn(ctx, request, provider, stagedEdit)
    }

    if (route === 'conversation_light') {
      return this.runLightweightConversationTurn(ctx, { provider, model: request.model ?? null, userText })
    }

    // Provedores de IA reais (Claude, Codex, Antigravity): fluxo agêntico unificado conduzido
    // pelo modelo com ferramentas MCP sob demanda (jamais roteamento rígido por palavras-chave).
    if (provider !== 'manual') {
      return this.runUnifiedAgenticChatTurn(ctx, request, {
        provider,
        userText,
        conversationMode,
        auxiliaryIntent,
        scopes,
        maxToolCalls: plan?.maxToolCalls,
        timeoutMs: plan?.timeoutMs,
        notice,
      })
    }

    // Modo local determinístico (`provider === 'manual'`): sem LLM externo, reutiliza os motores locais.
    if (/\b(desfa[çc]a|desfazer|reverta|reverter|volte\s+atr[áa]s|undo|rollback)\b/i.test(userText)) {
      return this.runManualLocalUndoTurn(ctx, projectId)
    }

    if (route === 'timeline_review') {
      ctx.setProvider('atlas_review_engine')
      ctx.mark('context_ready')
      ctx.stage('executing_tools', 'Revisando a edição')
      const review = await this.reviewTimelineFromChat(
        { projectId, userText, applyCorrections: request.applyCorrections === true },
        recording,
      )
      if (ctx.signal.aborted) return { status: 'cancelled' }
      return review.ok
        ? {
            status: 'completed',
            text: review.suggestions.join(' ') || null,
            result: { review, resolvedIntent: 'timeline_review', providerUsed: 'manual' },
          }
        : { status: 'error', error: review.error || 'Não foi possível revisar a edição.' }
    }

    if (route === 'creative_resource') {
      ctx.setProvider('atlas_creative_extension')
      ctx.mark('context_ready')
      ctx.stage('executing_tools', 'Criando o recurso original')
      const kind = inferCreativeExtensionKind(userText)
      const creative = await this.createCreativeExtension(
        {
          editorProjectId: projectId,
          request: {
            kind,
            title: userText.slice(0, 120),
            htmlSource: buildParametricCompositionHtml(userText, kind),
            parameters: { origem: 'chat_unificado', pedido: userText.slice(0, 400) },
            saveAsReusableRecipe: true,
            placeOnTimeline: null,
          },
        },
        recording,
      )
      if (ctx.signal.aborted) return { status: 'cancelled' }
      return creative.ok
        ? {
            status: 'completed',
            text: `Recurso original criado no sandbox local (${creative.compositionId} v${creative.version}).`,
            result: { creative, resolvedIntent: 'creative_resource', providerUsed: 'manual' },
          }
        : { status: 'error', error: creative.error || 'Não foi possível criar o recurso.' }
    }

    if (route === 'flow_visual') {
      ctx.setProvider('atlas_chat_flow')
      ctx.mark('context_ready')
      const allowAutoFlow = request.autonomyMode !== 'assisted'
      ctx.stage(
        'executing_tools',
        allowAutoFlow ? 'Enviando as cenas ao Google Flow' : 'Planejando as cenas no Flow (modo manual)',
      )
      const flow = await this.generateVisualsFromChat(
        { projectId, userText, liveDispatch: allowAutoFlow },
        recording,
      )
      if (ctx.signal.aborted) return { status: 'cancelled' }
      return flow.ok
        ? {
            status: 'completed',
            text: flow.planOnly
              ? `Planejamento visual no Flow: ${flow.plannedCount} cena(s) planejada(s) (sem crédito; clique em "Gerar B-rolls" para gerar).`
              : `Criação visual enviada ao Flow: ${flow.plannedCount} cena(s) enfileirada(s) (${flow.modalityPolicy}).`,
            result: { flow, resolvedIntent: 'flow_visual', providerUsed: 'manual' },
          }
        : { status: 'error', error: flow.error || 'Não foi possível solicitar ao Flow.' }
    }

    ctx.setProvider('manual')
    const director = await this.runOpenCreativeDirector({
      projectId,
      provider: 'manual',
      autonomyMode: 'manual',
      instruction: userText,
      model: request.model ?? null,
      applyImmediately: true,
      permissions: (request.permissions ?? undefined) as Partial<OpenCreativeEnginePermissions> | undefined,
      signal: ctx.signal,
      userMessageAlreadyRecorded: true,
      turnId: ctx.turnId,
      onLatencyMark: (mark) => ctx.mark(mark),
      onStageUpdate: (stage, message) =>
        ctx.stage(stage === 'planning_actions' ? 'waiting_first_token' : 'executing_tools', message),
    })
    if (ctx.signal.aborted) return { status: 'cancelled' }
    if (!director.ok || !director.session) {
      return { status: 'error', error: director.error || 'Não foi possível concluir a direção.' }
    }
    const summary =
      director.session.authorialDirectionNote || director.session.brief?.visualLanguage || 'Direção local aplicada pelo Atlas AI Director.'
    return {
      status: 'completed',
      text: summary,
      result: {
        appliedToProject: director.appliedToProject,
        session: director.session,
        resolvedIntent: 'direction',
        providerUsed: 'manual',
      },
    }
  }

  private isSpokenTurnWithPendingPlan(projectId: string, request: ChatTurnStartRequest): boolean {
    return Boolean(
      !request.action &&
        sanitizeVoiceAudioMeta(request.voiceAudio, isVoiceNotePath) &&
        getPendingEditorAtlasFlowPlan(projectId),
    )
  }

  /** Confirm exactly the native plan recently reviewed, without another model call. */
  private async startPendingFlowPlan(projectId: string): Promise<{ message: string; ok: boolean } | null> {
    const recentAssistant = this.conversationStore.getConversation(projectId).messages.filter(m => m.role === 'assistant').slice(-3)
    const plan = getPendingEditorAtlasFlowPlan(projectId)
    if (!plan || !recentAssistant.at(-1) || recentAssistant.at(-1)?.toolIntent !== 'flow_visual' || !recentAssistant.at(-1)?.text.includes('Plano salvo no Atlas Flow, sem iniciar geração')) return null
    return this.launchAtlasFlowPlan(projectId, plan.id)
  }

  private async launchAtlasFlowPlan(projectId: string, planId: string): Promise<{ message: string; ok: boolean }> {
    const plan = getPendingEditorAtlasFlowPlan(projectId)
    if (!plan || plan.id !== planId) return { ok:false, message:'Este plano mudou, já foi enviado ou pertence à rota anterior. Planeje novamente no Atlas Flow.' }
    const result = await confirmPendingEditorAtlasFlowPlan(projectId, planId)
    if (result.status !== 'ok') return { ok:false, message:result.error?.message || 'O lote não foi confirmado no Atlas Flow.' }
    return { ok:true, message:`Geração registrada no Atlas Flow: ${plan.sceneCount} cena(s). Acompanhe a galeria do projeto; os vídeos prontos são sincronizados com o Editor.` }
  }

  /** Carrega APENAS os blocos de contexto necessários para os escopos identificados sob demanda. */
  private buildOnDemandAgenticContext(
    project: EditorProject,
    scopes: AgenticChatContextScope[],
  ): AgenticChatOnDemandContext {
    const scopeSet = new Set(scopes)
    const linked = resolveLinkedAiStudioRunForEditorProject(project)
    const durationSec = Math.max(project.duration || 0, timelineDuration(project.timeline))
    const productionDossier = buildProductionDossier(resolveLinkedProductionRun(project), project)
    const latestExpansion = (() => {
      try {
        const sess = defaultCinematicExpansionOrchestrator.getLatestSessionForEditorProject(project.id)
        if (!sess || sess.requests.length === 0) return null
        const waitReasons = defaultCinematicExpansionOrchestrator.getSessionQueueWaitReasons(sess)
        return {
          sessionId: sess.sessionId,
          phase: sess.phase,
          flowProjectTitle: sess.boundRemoteFlowProjectTitle ?? null,
          flowProjectUrl: sess.boundRemoteFlowProjectUrl ?? null,
          requests: sess.requests.map((r) => ({
            sceneId: r.sceneId,
            status: r.status,
            model: r.selectedModel,
            remoteVideoJobId: r.remoteVideoJobId ?? null,
            queueWaitReason: waitReasons[r.sceneId] ?? null,
            errorMessage: r.errorMessage ?? null,
          })),
        }
      } catch {
        return null
      }
    })()
    const ctx: AgenticChatOnDemandContext = {
      editorProjectId: project.id,
      mcpProjectId: project.musicProjectId?.trim() || project.id,
      runId: linked?.runId ?? project.aiStudioRunId ?? null,
      projectName: project.musicName || project.name,
      aspect: project.timeline.aspect,
      fps: project.timeline.fps,
      durationSec,
      timelineVersion: project.timelineVersion ?? 1,
      production: {
        ...productionDossier,
        activeExpansion: latestExpansion,
      },
    }

    if (scopeSet.has('music')) {
      const musicCtx = buildMusicContextForEditorProject(project)
      let lyricsExcerpt: string | null = null
      let hasTimedCaptions = false
      try {
        if (project.musicTrackId && typeof musicRepository.get === 'function') {
          const track = musicRepository.get(project.musicTrackId)
          if (track?.captions?.length) {
            hasTimedCaptions = true
            lyricsExcerpt = track.captions
              .map((c) => c.text.trim())
              .filter(Boolean)
              .join('\n')
              .slice(0, 1200)
          }
        }
        if (linked && typeof aiStudioRepository.getRun === 'function') {
          const run = aiStudioRepository.getRun(linked.runId)
          if (run?.officialLyrics?.trim()) {
            lyricsExcerpt = run.officialLyrics.trim().slice(0, 1200)
          }
        }
      } catch {
        /* opcional */
      }
      ctx.music = {
        artistName: musicCtx.artistName ?? null,
        genreOrStyle: musicCtx.genreOrStyle ?? null,
        estimatedBpm: musicCtx.estimatedBpm ?? null,
        conceptTitle: musicCtx.conceptTitle ?? null,
        conceptSummary: musicCtx.conceptSummary ?? null,
        visualPalette: musicCtx.visualPalette ?? null,
        lyricsExcerpt,
        hasTimedCaptions,
      }
    }

    if (scopeSet.has('edit')) {
      let assetsById = new Map<string, { id: string; name: string; kind: string }>()
      let recentSnapshots: Array<{ snapshotId: string; version: number; label: string; createdAt: string }> = []
      try {
        const assets = editorRepository.listAssets(project.id)
        assetsById = new Map(assets.map((a) => [a.id, { id: a.id, name: a.name, kind: a.kind }]))
      } catch {
        /* opcional */
      }
      try {
        if (typeof editorRepository.listTimelineSnapshots === 'function') {
          recentSnapshots = editorRepository.listTimelineSnapshots(project.id).slice(0, 8)
        }
      } catch {
        /* opcional */
      }
      ctx.edit = buildCompactEditContext({
        timeline: project.timeline,
        assetsById,
        recentSnapshots,
      })
    }

    if (scopeSet.has('visual_flow')) {
      ctx.visualReferences = resolveEditorProjectReferences(project)
    }

    return ctx
  }

  /**
   * Motor Agêntico Unificado para provedores de IA (Claude, Codex, Antigravity).
   * - O modelo recebe contexto inteligente sob demanda + histórico persistente + ferramentas MCP
   *   habilitadas para edição conforme o pedido, com CostPolicyGate e limites anti-loop.
   * - O modelo decide se responde direto ou combina uma ou múltiplas ferramentas no mesmo turno.
   * - Emite atividade discreta por ferramenta (`ctx.stage`), streaming de texto (`ctx.delta`) e
   *   sincronização imediata do editor (`onProjectChanged`) quando a timeline ou ativos mudam.
   */
  private async runUnifiedAgenticChatTurn(
    ctx: ChatTurnExecutionContext,
    request: ChatTurnStartRequest,
    input: {
      provider: Exclude<EditingDirectorProvider, 'manual'>
      userText: string
      conversationMode: EditorConversationMode
      auxiliaryIntent: ChatToolIntent
      scopes: AgenticChatContextScope[]
      maxToolCalls?: number
      timeoutMs?: number
      /** Edição em etapas: instruções da etapa e rótulo do histórico (nulo = não gravar a resposta). */
      staged?: { briefing: string; label: string | null; readOnly: boolean; stage: EditorStageContext; neuralAuditTurnId?: string }
      /** Ação que o Atlas já executou nesta mensagem, para o modelo informar. */
      notice?: string | null
    },
  ): Promise<ChatTurnOutcome> {
    const recordAssistant = (message: Parameters<typeof this.recordAssistantMessage>[0]): void => {
      if (!input.staged) {
        this.recordAssistantMessage(message)
      } else if (input.staged.label) {
        this.recordAssistantMessage({
          ...message,
          executionSummary: [input.staged.label, message.executionSummary].filter(Boolean).join(' · '),
        })
      }
    }
    let project = editorRepository.getProject(ctx.projectId)
    if (!project) return { status: 'error', error: 'Projeto do Editor não encontrado.' }
    // Todo vídeo editado pela IA sai com a marca d'água própria dele, mesmo sem abrir o Editor antes.
    if ((input.conversationMode === 'execute' || input.staged) && input.scopes.includes('edit') && !project.timeline.watermarks.length) {
      try {
        project = await ensureEditorWatermark(project)
      } catch (error) {
        logger.warn('editor.watermark.auto_failed', { projectId: project.id, error: error instanceof Error ? error.message : String(error) })
      }
    }

    const autonomyMode = normalizeEditingDirectorAutonomyMode(
      request.autonomyMode ?? 'autonomous_direction',
      'autonomous_direction',
    )

    const readiness = await this.readProviderReadiness()
    const selection = resolveEditingDirectorSelection({
      selectedProvider: input.provider,
      autonomyMode,
      readiness,
    })
    if (!selection.ready || !selection.effectiveProvider || selection.effectiveProvider === 'manual') {
      try {
        recordAssistant({
          projectId: project.id,
          turnId: ctx.turnId,
          text: '',
          provider: input.provider,
          mode: input.conversationMode,
          toolIntent: input.auxiliaryIntent,
          error: selection.reason,
        })
      } catch {
        /* melhor esforço */
      }
      return { status: 'error', error: selection.reason }
    }

    const providerUsed = selection.effectiveProvider
    ctx.setProvider(providerUsed)

    const onDemandContext = this.buildOnDemandAgenticContext(project, input.scopes)
    const prepareBroll = request.action?.kind === 'prepare_broll'
    const wantsGeneration = !input.staged && input.conversationMode === 'execute' &&
      (prepareBroll || wantsFlowGeneration(input.userText))
    if (onDemandContext.music && (wantsGeneration || input.staged)) {
      ctx.stage('preparing_context', 'Lendo o mapa musical e o áudio master')
      onDemandContext.music.timing = await getEditorMusicalMap(project, editorRepository.listAssets(project.id))
      if (ctx.signal.aborted) return { status: 'cancelled' }
    }
    const persistedFreedom = this.getProductionCreativeFreedom(project.id)
    const mergedPermissions: Partial<OpenCreativeEnginePermissions> = {
      allowComfyExpansion: persistedFreedom.allowComfyAdditionalTakes,
      ...((request.permissions ?? {}) as Partial<OpenCreativeEnginePermissions>),
      ...EDITOR_ALWAYS_ON_PERMISSIONS,
      allowFlowNewImages: true,
      allowFlowExpansion: true,
    }

    let linkedOwnerUserId = 'local_default'
    let linkedWorkspaceFolderPath: string | null = null
    let linkedRunDirectorModel: string | null = null
    let linkedRunDirectorEffort: string | null = null
    try {
      const linked = resolveLinkedAiStudioRunForEditorProject(project)
      if (linked) {
        linkedOwnerUserId = linked.ownerUserId
        const linkedRun =
          typeof aiStudioRepository.getRun === 'function' ? aiStudioRepository.getRun(linked.runId) : null
        if (linkedRun?.workspaceFolderPath) linkedWorkspaceFolderPath = linkedRun.workspaceFolderPath
        if (linkedRun?.productionConfig) {
          const effDir = resolveEffectiveStageDirector(linkedRun.productionConfig, 'editing')
          if (effDir.provider === providerUsed) {
            linkedRunDirectorModel = effDir.model
            linkedRunDirectorEffort = effDir.effort
          }
        }
      } else if (project.musicProjectId && typeof aiStudioRepository.getProjectOwnerUserId === 'function') {
        const musicOwner = aiStudioRepository.getProjectOwnerUserId(project.musicProjectId)
        if (musicOwner) linkedOwnerUserId = musicOwner
      }
    } catch {
      /* projeto independente ou mock de teste */
    }

    const neuralContext = await prepareEditorNeuralContext({ editorProjectId:project.id, userText:input.userText, scopes:input.scopes, staged:!!input.staged }, linkedOwnerUserId, ctx.signal)
    if (ctx.signal.aborted) return { status: 'cancelled' }

    let isolatedAgentWorkspaceDir: string
    try {
      const rootDir = editorRoot()
      isolatedAgentWorkspaceDir = rootDir
        ? path.join(rootDir, project.id, 'agent-workspace')
        : path.join(os.tmpdir(), 'atlas-editor-agent-workspaces', project.id)
    } catch {
      isolatedAgentWorkspaceDir = path.join(os.tmpdir(), 'atlas-editor-agent-workspaces', project.id)
    }
    try {
      fs.mkdirSync(isolatedAgentWorkspaceDir, { recursive: true })
    } catch {
      /* melhor esforço */
    }
    const scopedReadableDirs = [
      isolatedAgentWorkspaceDir,
      ...(linkedWorkspaceFolderPath && fs.existsSync(linkedWorkspaceFolderPath)
        ? [path.resolve(linkedWorkspaceFolderPath)]
        : []),
    ].filter((dir, idx, arr) => Boolean(dir) && fs.existsSync(dir) && arr.indexOf(dir) === idx)

    // A classificação do chat não é autorização; planejamento explícito continua somente leitura.
    const isConsultationTurn = prepareBroll || input.staged?.readOnly === true
    const claudeUsesHttpApi =
      providerUsed === 'claude' && this.deps.claudeService?.getStatus().activeModality === 'anthropic_api'
    const isFreeProvider = isFreeEditingDirectorProvider(providerUsed)
    const maxToolCalls =
      typeof input.maxToolCalls === 'number' && input.maxToolCalls > 0
        ? Math.floor(input.maxToolCalls)
        : isConsultationTurn
          ? (isFreeProvider ? 30 : 60)
          : (isFreeProvider ? 200 : 400)

    const mcpSession = claudeUsesHttpApi
      ? null
      : createScopedEditorMcpSession({
          ownerUserId: linkedOwnerUserId,
          label: `editor-agent:${providerUsed}:${project.id.slice(0, 8)}:${ctx.turnId.slice(-6)}`,
          permissions: mergedPermissions,
          autonomyMode: prepareBroll ? 'assisted' : autonomyMode,
          consultationTurn: isConsultationTurn,
          interactiveChat: true,
          allowBrollPlanning: prepareBroll || (!input.staged && autonomyMode === 'assisted' && input.conversationMode === 'execute'),
          uniqueServerName: providerUsed === 'antigravity',
          requireStdioBundle: !isFreeProvider,
          maxToolCalls,
          maxConsecutiveIdenticalCalls: 4,
          // Retomar uma sessão de expansão dispara gerações no Flow: fora do escopo da edição em etapas.
          // Mensagem falada com plano pendente: o modelo também não pode iniciar a geração por ela.
          extraDeniedTools: [
            ...(input.staged ? ['expansion_control_session'] : []),
            ...(this.isSpokenTurnWithPendingPlan(project.id, request) ? ['atlas_flow_create'] : []),
          ],
          ...(input.staged ? { stageToolScope: { kind: input.staged.stage.kind, visualFlow: input.scopes.includes('visual_flow') } } : {}),
          editorDirectionContext: { editorProjectId: project.id, getAudiovisualFormat: () => undefined, fullEditAuthority: true },
          ...(input.staged?.neuralAuditTurnId ? {neuralAuditTurnId:input.staged.neuralAuditTurnId}:{}),
        })

    if (prepareBroll && !mcpSession?.exposedTools.includes('atlas_flow_plan')) {
      mcpSession?.cleanup()
      const error = claudeUsesHttpApi
        ? 'O planejamento de B-rolls precisa das ferramentas do Editor. Selecione Claude CLI, Codex ou Antigravity.'
        : 'A ferramenta de planejamento de B-rolls está indisponível nesta sessão do Editor.'
      recordAssistant({
        projectId: project.id,
        turnId: ctx.turnId,
        text: '',
        provider: providerUsed,
        mode: input.conversationMode,
        toolIntent: 'flow_visual',
        error,
      })
      return { status: 'error', error }
    }

    const historyMessages = this.conversationStore
      .getConversation(project.id)
      .messages.filter((m) => m.clientMessageId !== ctx.clientMessageId)
      .filter(m => !input.staged || !m.turnId?.startsWith(ctx.turnId.split(':')[0] + ':'))

    const allowNewImages = true
    const previousPlanId = getPendingEditorAtlasFlowPlan(project.id)?.id

    // Antigravity pesquisa com ferramentas próprias; a leitura de páginas segue as permissões do CLI.
    const webResearch = mergedPermissions.allowWebResearch === true && !claudeUsesHttpApi && input.scopes.some((s) => s !== 'chat_light')
    const webTools = webResearch ? ['WebSearch', 'WebFetch'] : []

    const prompt = buildAgenticChatPrompt({
      flowGeneration: wantsGeneration
        ? { state: autonomyMode === 'assisted' ? 'confirm' : 'start', allowNewImages, planningOnly: prepareBroll }
        : null,
      userText: input.userText,
      mode: input.conversationMode,
      autonomyMode,
      provider: providerUsed,
      scopes: input.scopes,
      context: input.staged ? compactStagedAgenticContext(onDemandContext, input.staged.stage) : onDemandContext,
      stageContext: input.staged?.stage,
      historyMessages,
      mcpAttached: Boolean(mcpSession?.attached),
      exposedTools: mcpSession?.exposedTools ?? [],
      stageBriefing: input.staged?.briefing ?? null,
      readOnlyStage: isConsultationTurn,
      notice: input.notice ?? null,
      neuralContext: neuralContext?.block,
      artistRepetition: this.readArtistRepetition(project),
      otherVideos: input.scopes.some((s) => s !== 'chat_light') ? readOtherVideos(project, linkedOwnerUserId) : [],
      artistKey: artistKeyOf(project),
      webResearch,
    })
    ctx.mark('context_ready')

    const beforeVersion = project.timelineVersion ?? 1
    const beforeAssetCount = (() => {
      try {
        return editorRepository.listAssets(project.id).length
      } catch {
        return 0
      }
    })()

    const providerLabel = EDITING_DIRECTOR_PROVIDER_LABELS[providerUsed]
    ctx.stage('starting_provider', `Iniciando ${providerLabel}`)

    let streamed = ''
    const onDelta = (delta: string) => {
      if (!delta) return
      streamed += delta
      ctx.delta(delta)
    }
    const onReady = () => {
      ctx.mark('provider_ready')
      ctx.stage('waiting_first_token')
    }

    let lastReportedToolCount = 0
    let emittedLiveProjectChangeCount = 0
    const MUTATING_MCP_TOOLS = new Set([
      'timeline_apply_patch',
      'timeline_rollback',
      'execute_creative_code',
      'render_remotion_video',
      'render_blender_scene',
      'create_video_watermark',
      'import_external_asset',
      'stock_acquire_and_import',
      'expansion_reconcile_and_import',
      'atlas_flow_import',
    ])

    const mcpProgressPoller = mcpSession?.attached
      ? setInterval(() => {
          try {
            const execs = mcpSession.getToolExecutions()
            if (execs.length <= lastReportedToolCount) return
            const newlyCompleted = execs.slice(lastReportedToolCount)
            lastReportedToolCount = execs.length
            const latest = newlyCompleted[newlyCompleted.length - 1]
            if (latest) {
              ctx.stage('executing_tools', describeMcpToolActivity(latest.toolName))
            }
            const mutatedNow = newlyCompleted.some(
              (t) => t.status === 'ok' && MUTATING_MCP_TOOLS.has(t.toolName),
            )
            if (mutatedNow) {
              emittedLiveProjectChangeCount += 1
              this.onProjectChangedCallback?.({
                projectId: project.id,
                reason: 'progressive-sync',
                sceneNumber: 0,
                message: `Atlas AI Director atualizou o projeto (${latest?.toolName ?? 'MCP'}).`,
              })
            }
          } catch {
            /* melhor esforço */
          }
        }, 600)
      : null
    mcpProgressPoller?.unref?.()

    const timeoutMs = Math.max(
      30_000,
      input.timeoutMs ?? 60 * (providerUsed === 'claude' || providerUsed === 'antigravity' ? 2 : 1) * 60 * 1000,
    )

    let tokenUsage: ProviderTokenUsage | null = null
    let modelUsed: string | null = request.model?.trim() || linkedRunDirectorModel || null
    const usageFor = (toolCalls: number): EditorAiUsage => ({ provider: providerUsed, model: modelUsed, promptChars: prompt.length, toolCalls, tokens: tokenUsage })
    try {
      let rawText = ''
      let externalConversationId: string | null = null

      if (providerUsed === 'claude') {
        if (!this.deps.claudeService) {
          throw new Error('Serviço Claude indisponível no processo principal.')
        }
        const res = await this.deps.claudeService.runAuthorizedPrompt({
          prompt,
          cwd: isolatedAgentWorkspaceDir,
          addDirs: scopedReadableDirs,
          model: modelUsed,
          effort: linkedRunDirectorEffort || EDITOR_CLAUDE_EFFORT,
          timeoutMs,
          signal: ctx.signal,
          explicitUserAuthorization: true,
          ...(mcpSession?.attached && mcpSession.mcpConfigPath
            ? {
                mcpConfigPath: mcpSession.mcpConfigPath,
                strictMcpConfig: true,
                allowedTools: [`mcp__${mcpSession.serverName}__*`, ...webTools],
                disallowedTools: ['Bash', 'Edit', 'Write', 'NotebookEdit'],
              }
            : {
                mcpConfigPath: lightweightEmptyMcpConfigPath(),
                strictMcpConfig: true,
                ...(webTools.length ? { allowedTools: webTools } : {}),
                disallowedTools: ['Bash', 'Edit', 'Write', 'NotebookEdit'],
              }),
          onTextDelta: onDelta,
          onProviderReady: onReady,
        })
        rawText = res.text
        tokenUsage = res.tokenUsage ?? null
        modelUsed = res.canonicalModel || res.requestedModel || modelUsed
        externalConversationId = res.sessionId ?? null
      } else if (providerUsed === 'codex') {
        if (!this.deps.codexService) {
          throw new Error('Serviço Codex indisponível no processo principal.')
        }
        const settings = settingsRepository.get()
        const resolvedCodexModel = request.model?.trim() || linkedRunDirectorModel || null
        let sawChunk = false
        rawText = await this.deps.codexService.runChatPrompt(
          prompt,
          ctx.signal,
          scopedReadableDirs,
          {
            model: resolvedCodexModel,
            ...(linkedRunDirectorEffort ? { effort: linkedRunDirectorEffort } : {}),
            cwd: isolatedAgentWorkspaceDir,
            sandboxMode: 'read-only',
            ignoreUserConfig: Boolean(mcpSession?.attached),
            ...(mcpSession?.attached && mcpSession.mcpServers
              ? { mcpServers: mcpSession.mcpServers }
              : {}),
            ...(webResearch ? { webSearch: true } : {}),
            onTokenUsage: (usage) => { tokenUsage = usage },
            onStdoutChunk: (chunk: string) => {
              if (!sawChunk) {
                sawChunk = true
                onReady()
              }
              const cleaned = chunk
                .split(/\r?\n/)
                .filter((line) => line.trim() && !/^\s*\[/.test(line))
                .join('\n')
              if (cleaned) onDelta((streamed ? '\n' : '') + cleaned)
            },
          },
        )
        modelUsed = resolvedCodexModel || settings.defaultCodexModel || 'codex'
      } else if (providerUsed === 'antigravity') {
        if (!this.deps.antigravityService) {
          throw new Error('Serviço Antigravity indisponível no processo principal.')
        }
        if (typeof this.deps.antigravityService.runAgenticChatTurn === 'function') {
          let sawReady = false
          const res = await this.deps.antigravityService.runAgenticChatTurn({
            prompt,
            allowedImageDirs: scopedReadableDirs,
            ...(mcpSession?.attached && mcpSession.mcpServers
              ? {
                  mcpServers: mcpSession.mcpServers,
                  inactivityTimeoutMs: Math.min(timeoutMs, 25 * 60 * 1000),
                  maxWallClockMs: timeoutMs,
                  maxResumeAttempts: 1,
                }
              : {}),
            signal: ctx.signal,
            timeoutMs,
            model: request.model?.trim() || linkedRunDirectorModel || null,
            effort: linkedRunDirectorEffort,
            onStepLabel: (label) => {
              if (!sawReady) {
                sawReady = true
                onReady()
              }
              ctx.stage('executing_tools', label)
            },
            onTextDelta: (delta) => {
              if (!sawReady) {
                sawReady = true
                onReady()
              }
              onDelta(delta)
            },
          })
          rawText = res.text
          tokenUsage = res.tokenUsage ?? null
          modelUsed = res.modelUsed || modelUsed
          externalConversationId = res.conversationId ?? null
        } else {
          const structured = await this.deps.antigravityService.runMediaStructuredPrompt({
            schemaFile: 'editor-chat-light-schema.json',
            schema: LIGHTWEIGHT_CONVERSATION_SCHEMA,
            prompt,
            invalidMessage: 'O Antigravity não devolveu uma resposta válida.',
            timeoutMs,
            printTimeout: `${Math.max(2, Math.round(timeoutMs / 60_000))}m`,
            model: request.model?.trim() || linkedRunDirectorModel || null,
          })
          rawText = String((structured as { reply?: unknown }).reply ?? '')
        }
      } else if (isFreeEditingDirectorProvider(providerUsed)) {
        if (!this.deps.aiModelsHub) {
          throw new Error('Serviço de modelos gratuitos indisponível no processo principal.')
        }
        const freeRes = await runFreeModelsEditorTurn({
          aiModelsHub: this.deps.aiModelsHub,
          provider: providerUsed,
          model: request.model?.trim() || linkedRunDirectorModel || null,
          prompt,
          userText: input.userText,
          mcpSession,
          signal: ctx.signal,
          onProviderReady: onReady,
          onStepLabel: (label) => ctx.stage('executing_tools', label),
          onTextDelta: onDelta,
        })
        rawText = freeRes.text
        tokenUsage = freeRes.tokenUsage
        modelUsed = freeRes.modelUsed || modelUsed
        if (freeRes.providerUsed && freeRes.providerUsed !== providerUsed) {
          ctx.setProvider(freeRes.providerUsed)
        }
      }

      if(neuralContext&&!ctx.signal.aborted)void recordNeuralContextUsage(linkedOwnerUserId,neuralContext,providerUsed,prompt,tokenUsage)
      const rawToolExecs = mcpSession?.getToolExecutions() ?? []
      const toolsInvoked = rawToolExecs.map((t) => ({
        toolName: t.toolName,
        status: t.status,
        durationMs: t.durationMs,
        ...(t.summary ? { summary: t.summary } : {}),
      }))

      if (ctx.signal.aborted) {
        try {
          recordAssistant({
            projectId: project.id,
            turnId: ctx.turnId,
            text: streamed.trim() || 'Execução interrompida pelo usuário.',
            provider: providerUsed,
            mode: input.conversationMode,
            executionSummary: 'Turno interrompido pelo usuário.',
            cancelled: true,
            toolIntent: input.auxiliaryIntent,
            toolsInvoked,
            aiUsage: usageFor(toolsInvoked.length),
          })
        } catch {
          /* melhor esforço */
        }
        return { status: 'cancelled', text: streamed.trim() || null, result: { aiUsage: usageFor(toolsInvoked.length) } }
      }

      const afterProject = editorRepository.getProject(project.id)
      const afterVersion = afterProject?.timelineVersion ?? beforeVersion
      const afterAssetCount = (() => {
        try {
          return editorRepository.listAssets(project.id).length
        } catch {
          return beforeAssetCount
        }
      })()
      const timelineMutated =
        afterVersion !== beforeVersion ||
        rawToolExecs.some(
          (t) =>
            t.status === 'ok' &&
            (t.toolName === 'timeline_apply_patch' || t.toolName === 'timeline_rollback'),
        )
      const assetsMutated = afterAssetCount !== beforeAssetCount

      if ((timelineMutated || assetsMutated) && emittedLiveProjectChangeCount === 0) {
        this.onProjectChangedCallback?.({
          projectId: project.id,
          reason: 'progressive-sync',
          sceneNumber: 0,
          message: timelineMutated
            ? `Atlas AI Director (${providerLabel}) atualizou a timeline (rev ${afterVersion}).`
            : `Atlas AI Director (${providerLabel}) adicionou recursos ao projeto.`,
        })
      }

      const resolvedIntent: ChatToolIntent = rawToolExecs.some(
        (t) =>
          t.toolName === 'execute_creative_code' ||
          t.toolName === 'render_remotion_video' ||
          t.toolName === 'render_blender_scene',
      )
        ? 'creative_resource'
        : rawToolExecs.some((t) => t.toolName.startsWith('atlas_flow_') || t.toolName.startsWith('expansion_'))
          ? 'flow_visual'
          : rawToolExecs.some(
                (t) =>
                  t.toolName === 'inspect_render' ||
                  t.toolName === 'render_timeline_proxy' ||
                  t.toolName === 'detect_scenes',
              )
            ? 'timeline_review'
            : input.auxiliaryIntent

      const executionSummary = timelineMutated
        ? `Timeline atualizada (rev ${beforeVersion} → ${afterVersion}) · ${toolsInvoked.length} ferramenta(s).`
        : toolsInvoked.length > 0
          ? `${toolsInvoked.length} ferramenta(s) utilizada(s) sem alterar a timeline.`
          : null

      const answerText = String(rawText ?? '').trim() || streamed.trim() || 'Concluído.'
      if (!streamed && answerText) ctx.delta(answerText)

      // Only native Atlas Flow is allowed to dispatch new B-rolls.
      let flowNote: string | null = null
      const usedAtlasFlow = rawToolExecs.some(t => t.toolName === 'atlas_flow_create' && t.status === 'ok')
      const plannedAtlasFlow = rawToolExecs.some(t => t.toolName === 'atlas_flow_plan' && t.status === 'ok')
      const pending = plannedAtlasFlow ? getPendingEditorAtlasFlowPlan(project.id) : null
      if (usedAtlasFlow) {
        flowNote = 'Pedido registrado no Atlas Flow. Acompanhe o lote na galeria; as mídias são sincronizadas com o Editor em segundo plano.'
      } else if (pending && pending.id !== previousPlanId) {
        if (wantsGeneration && autonomyMode !== 'assisted' &&
            (pending.sceneCount <= MAX_UNCONFIRMED_FLOW_SCENES || statesSceneAmount(input.userText))) {
          flowNote = (await this.launchAtlasFlowPlan(project.id, pending.id)).message
        } else {
          flowNote = `Plano salvo no Atlas Flow, sem iniciar geração. Revise as ${pending.sceneCount} cena(s) e clique em "Gerar ${pending.sceneCount} B-roll${pending.sceneCount === 1 ? '' : 's'}".`
        }
      } else if (wantsGeneration || prepareBroll) {
        flowNote = 'Nenhum lote novo foi confirmado no Atlas Flow neste turno. Confira o vínculo, as referências e os modelos disponíveis. Nenhuma geração legada foi enviada.'
      }
      if (flowNote) ctx.delta(`\n\n${flowNote}`)
      const finalText = flowNote ? `${answerText}\n\n${flowNote}` : answerText

      try {
        recordAssistant({
          projectId: project.id,
          turnId: ctx.turnId,
          text: finalText,
          provider: providerUsed,
          mode: timelineMutated || assetsMutated ? 'execute' : input.conversationMode,
          executionSummary,
          externalConversationId,
          toolIntent: resolvedIntent,
          toolsInvoked,
          aiUsage: usageFor(toolsInvoked.length),
        })
      } catch {
        /* banco indisponível em mock */
      }

      return {
        status: 'completed',
        text: finalText,
        ...(input.staged ? {
          previewReceipts: rawToolExecs.filter((tool) => tool.toolName === 'render_timeline_proxy' || tool.toolName === 'inspect_render'),
        } : {}),
        result: {
          appliedToProject: timelineMutated,
          timelineMutated,
          mcpAttached: Boolean(mcpSession?.attached),
          toolsInvoked,
          resolvedIntent,
          providerUsed,
          modelUsed,
          scopes: input.scopes,
          aiUsage: usageFor(toolsInvoked.length),
        },
      }
    } catch (error) {
      const rawToolExecs = mcpSession?.getToolExecutions() ?? []
      const toolsInvoked = rawToolExecs.map((t) => ({
        toolName: t.toolName,
        status: t.status,
        durationMs: t.durationMs,
        ...(t.summary ? { summary: t.summary } : {}),
      }))
      if (ctx.signal.aborted) {
        try {
          recordAssistant({
            projectId: project.id,
            turnId: ctx.turnId,
            text: streamed.trim() || 'Execução interrompida pelo usuário.',
            provider: providerUsed,
            mode: input.conversationMode,
            cancelled: true,
            toolIntent: input.auxiliaryIntent,
            toolsInvoked,
            aiUsage: usageFor(toolsInvoked.length),
          })
        } catch {
          /* melhor esforço */
        }
        return { status: 'cancelled', text: streamed.trim() || null, result: { aiUsage: usageFor(toolsInvoked.length) } }
      }
      if (emittedLiveProjectChangeCount === 0) {
        const mutatedBeforeError = rawToolExecs.some(
          (t) => t.status === 'ok' && MUTATING_MCP_TOOLS.has(t.toolName),
        )
        if (mutatedBeforeError) {
          this.onProjectChangedCallback?.({
            projectId: project.id,
            reason: 'progressive-sync',
            sceneNumber: 0,
            message: `Atlas AI Director (${providerLabel}) gravou alterações antes da interrupção.`,
          })
        }
      }
      const safeError = sanitizeClaudeDiagnosticText(
        error instanceof Error ? error.message : String(error),
        300,
      )
      try {
        recordAssistant({
          projectId: project.id,
          turnId: ctx.turnId,
          text: streamed.trim(),
          provider: providerUsed,
          mode: input.conversationMode,
          toolIntent: input.auxiliaryIntent,
          toolsInvoked,
          aiUsage: usageFor(toolsInvoked.length),
          error: safeError,
        })
      } catch {
        /* melhor esforço */
      }
      return { status: 'error', error: safeError, text: streamed.trim() || null, result: { aiUsage: usageFor(toolsInvoked.length) } }
    } finally {
      if (mcpProgressPoller) clearInterval(mcpProgressPoller)
      mcpSession?.cleanup()
    }
  }

  /** Pedido de edição do clipe inteiro, ou retomada de uma edição em etapas pausada. */
  private resolveStagedEdit(input: {
    ctx: ChatTurnExecutionContext
    request: ChatTurnStartRequest
    provider: EditingDirectorProvider
    userText: string
    conversationMode: EditorConversationMode
  }): StagedEditRunInput | null {
    // Modo grátis (Groq/Cloudflare) opera em 1 pedido focado por vez, preservando a cota diária.
    if (input.provider === 'manual' || isFreeEditingDirectorProvider(input.provider)) return null
    const job = this.stagedEditStore.get(input.ctx.projectId)
    if (job && job.status !== 'completed') {
      const lastAssistantTurnId =
        this.conversationStore
          .getConversation(input.ctx.projectId)
          .messages.filter((m) => m.role === 'assistant')
          .at(-1)?.turnId ?? null
      if (isStagedEditResumeRequest(input.userText, job, lastAssistantTurnId)) {
        return { kind: 'resume', job, note: input.userText }
      }
    }

    if (input.conversationMode !== 'execute' || !isWholeClipEditRequest(input.userText)) return null
    const project = editorRepository.getProject(input.ctx.projectId)
    if (!project) return null
    const durationSec = Math.max(project.duration || 0, timelineDuration(project.timeline))
    if (durationSec <= 0) return null
    return { kind: 'start', projectId: project.id, request: input.userText, durationSec }
  }

  /** Edição do clipe inteiro: uma sessão nova do provedor por etapa, dentro do mesmo turno do chat. */
  private async runStagedEditTurn(
    ctx: ChatTurnExecutionContext,
    request: ChatTurnStartRequest,
    provider: Exclude<EditingDirectorProvider, 'manual'>,
    input: StagedEditRunInput,
  ): Promise<ChatTurnOutcome> {
    const { projectId } = ctx
    const recordAssistant: StagedEditRunnerDeps['recordAssistant'] = (message) => {
      try {
        this.recordAssistantMessage({
          ...message,
          projectId,
          provider,
          mode: 'execute',
          toolIntent: 'direction',
        })
      } catch {
        /* o progresso continua salvo em StagedEditJobStore */
      }
    }
    if (this.supervisor.getSession(projectId)?.status === 'running') {
      const error =
        'Há uma sessão de edição em andamento neste projeto. Interrompa-a ou aguarde a conclusão para pedir outra edição.'
      recordAssistant({ turnId: ctx.turnId, text: '', error })
      return Promise.resolve({ status: 'error', error })
    }
    const onCheckpoint = await createContinuityRecorder(projectId, provider, input.kind === 'resume' ? input.job.jobId : null, this.stagedEditStore,ctx.turnId)
    if (ctx.signal.aborted) {onCheckpoint?.dispose();return { status: 'cancelled' }}
    if (input.kind === 'resume') {
      const error = await neuralResumeBlockReason(projectId,input.job,ctx.turnId,provider,this.stagedEditStore)
      if (ctx.signal.aborted) {onCheckpoint?.dispose();return { status: 'cancelled' }}
      if (error) {
        onCheckpoint?.dispose()
        recordAssistant({turnId:ctx.turnId,text:'',error})
        return {status:'error',error}
      }
    }
    return runStagedEdit(
      {
        store: this.stagedEditStore,
        onCheckpoint,
        getTimelineVersion: () => editorRepository.getProject(projectId)?.timelineVersion ?? null,
        getPreviewTarget: () => {
          const project = editorRepository.getProject(projectId)
          if (!project) return null
          const audioTracks = new Set(project.timeline.tracks.filter((track) => track.kind === 'audio' && !track.muted).map((track) => track.id))
          return {
            revision: project.timelineVersion ?? 1,
            durationSec: mediaTimelineDuration(project.timeline),
            fps: project.timeline.fps,
            requireAudio: project.timeline.clips.some((clip) => audioTracks.has(clip.trackId) && !clip.muted && clip.volume > 0),
          }
        },
        saveInitialSnapshot: (jobId) => {
          const project = editorRepository.getProject(projectId)
          if (!project) return null
          return (
            editorRepository.saveTimelineSnapshot?.({
              projectId,
              version: project.timelineVersion ?? 1,
              timeline: project.timeline,
              label: STAGED_EDIT_INITIAL_SNAPSHOT_LABEL,
              requestId: jobId,
              actor: 'system',
            })?.snapshotId ?? null
          )
        },
        auditUniqueness: () => {
          const project = editorRepository.getProject(projectId)
          if (!project) return null
          return auditProjectUniqueness(project, resolveLinkedAiStudioRunForEditorProject(project)?.ownerUserId ?? 'local_default')
        },
        recordAssistant,
        runTurn: (turnCtx, turn) =>
          this.runUnifiedAgenticChatTurn(turnCtx, request, {
            provider,
            userText: turn.userText,
            conversationMode: turn.readOnly ? 'consult' : 'execute',
            auxiliaryIntent: 'direction',
            scopes: [
              'music', 'edit',
              ...(resolveAgenticContextScopes({ userText: [turn.userText, turn.stage.objective].filter(Boolean).join(' '), mode: 'execute' }).includes('visual_flow') ? ['visual_flow' as const] : []),
              ...(turn.stage.kind !== 'planning' ? ['review' as const] : []),
            ],
            maxToolCalls: turn.stage.kind === 'planning' ? 60 : 400,
            staged: { briefing: turn.briefing, label: turn.label, readOnly: turn.readOnly, stage: turn.stage, ...(onCheckpoint ? {neuralAuditTurnId:ctx.turnId}: {}) },
          }),
      },
      ctx,
      input,
    ).then((outcome) => {
      if ((outcome.result?.stagedEdit as { status?: string } | undefined)?.status === 'completed') this.rememberArtistEdit(projectId)
      return outcome
    }).finally(()=>onCheckpoint?.dispose())
  }

  /** Padrões repetidos nos clipes anteriores do mesmo artista. Falha de leitura nunca impede a edição. */
  private readArtistRepetition(project: EditorProject): ArtistRepetitionDiagnosis | null {
    const artistId = project.channelId || project.channelName
    if (!artistId) return null
    try {
      return new CinematicMemoryStore().diagnoseForNewProduction(artistId, 5, project.id)
    } catch {
      return null
    }
  }

  /** Guarda a estrutura do clipe concluído para que o próximo do artista não a repita. */
  private rememberArtistEdit(projectId: string): void {
    try {
      const project = editorRepository.getProject(projectId)
      const artistId = project?.channelId || project?.channelName
      if (!project || !artistId) return
      new CinematicMemoryStore().recordProductionTimeline({
        artistId, artistName: project.channelName || artistId, projectId: project.id, projectName: project.name, timeline: project.timeline,
        narrativeStrategy: this.stagedEditStore.get(projectId)?.direction.slice(0, 400) ?? '', paletteSummary: '', typographyStyle: '', userApproved: false,
      })
    } catch (error) {
      logger.warn('editor.artist_memory.record_failed', { projectId, message: error instanceof Error ? error.message : String(error) })
    }
  }

  /** Rollback determinístico local para o modo `manual` (quando o usuário pede para desfazer). */
  private runManualLocalUndoTurn(ctx: ChatTurnExecutionContext, projectId: string): ChatTurnOutcome {
    ctx.setProvider('manual')
    ctx.mark('context_ready')
    ctx.stage('executing_tools', 'Desfazendo última alteração na timeline…')
    const project = editorRepository.getProject(projectId)
    if (!project) return { status: 'error', error: 'Projeto do Editor não encontrado.' }
    const snaps =
      typeof editorRepository.listTimelineSnapshots === 'function'
        ? editorRepository.listTimelineSnapshots(project.id)
        : []
    const target = snaps[0]
    if (!target || typeof editorRepository.loadTimelineSnapshot !== 'function') {
      const msg = 'Não há snapshot anterior salvo para desfazer neste projeto.'
      this.recordAssistantMessage({
        projectId: project.id,
        turnId: ctx.turnId,
        text: msg,
        provider: 'manual',
        mode: 'execute',
        toolIntent: 'direction',
      })
      return { status: 'completed', text: msg, result: { appliedToProject: false, providerUsed: 'manual' } }
    }
    const loaded = editorRepository.loadTimelineSnapshot(project.id, target.snapshotId)
    if (!loaded) {
      return { status: 'error', error: 'Não foi possível carregar o snapshot anterior da timeline.' }
    }
    editorRepository.saveTimelineSnapshot?.({
      projectId: project.id,
      version: project.timelineVersion ?? 1,
      timeline: project.timeline,
      label: `Pré-rollback local para ${target.snapshotId}`,
      actor: 'agent',
    })
    editorRepository.updateProject(project.id, { timeline: loaded.timeline })
    const msg = `Última alteração desfeita: timeline restaurada para a revisão ${loaded.version} (${target.label}).`
    this.onProjectChangedCallback?.({
      projectId: project.id,
      reason: 'progressive-sync',
      sceneNumber: 0,
      message: msg,
    })
    this.recordAssistantMessage({
      projectId: project.id,
      turnId: ctx.turnId,
      text: msg,
      provider: 'manual',
      mode: 'execute',
      executionSummary: `Rollback para rev ${loaded.version}.`,
      toolIntent: 'direction',
      toolsInvoked: [{ toolName: 'timeline_rollback', status: 'ok' }],
    })
    return {
      status: 'completed',
      text: msg,
      result: {
        appliedToProject: true,
        timelineMutated: true,
        toolsInvoked: [{ toolName: 'timeline_rollback', status: 'ok' }],
        providerUsed: 'manual',
      },
    }
  }

  /**
   * Etapa 8B — rota conversacional leve: responde perguntas/conversa simples com contexto
   * compacto (registro do projeto + resumo da timeline + histórico), sem sessão MCP, sem
   * varrer a produção (runs, referências, takes, Bíblia Visual) e com streaming quando o
   * provedor suporta. Nunca altera a timeline.
   */
  private async runLightweightConversationTurn(
    ctx: ChatTurnExecutionContext,
    input: { provider: EditingDirectorProvider; model: string | null; userText: string },
  ): Promise<ChatTurnOutcome> {
    const project = editorRepository.getProject(ctx.projectId)
    if (!project) return { status: 'error', error: 'Projeto do Editor não encontrado.' }

    const recordAnswer = (answer: { text: string; provider: string; error?: string | null; cancelled?: boolean; aiUsage?: EditorAiUsage }) => {
      try {
        this.recordAssistantMessage({
          projectId: project.id,
          turnId: ctx.turnId,
          text: answer.text,
          provider: answer.provider,
          mode: 'consult',
          toolIntent: 'direction',
          error: answer.error ?? null,
          cancelled: answer.cancelled,
          aiUsage: answer.aiUsage,
        })
      } catch {
        /* banco indisponível: o evento do turno ainda informa o resultado */
      }
    }

    const inventory = /^(quantos?|quantas?)\s+(clipes?|trilhas?)\s+(tem|h[áa]|existem?)\s+(na\s+|a\s+)?timeline\s*\?$/i.exec(input.userText.trim())
    if (inventory) {
      const tracks = inventory[2]!.toLowerCase().startsWith('trilha')
      const count = tracks ? project.timeline.tracks.length : project.timeline.clips.length
      const text = `A timeline tem ${count} ${tracks ? (count === 1 ? 'trilha' : 'trilhas') : (count === 1 ? 'clipe' : 'clipes')}.`
      ctx.setProvider('manual')
      ctx.mark('context_ready')
      ctx.delta(text)
      recordAnswer({ text, provider: 'manual' })
      return { status: 'completed', text, result: { providerUsed: 'manual', appliedToProject: false } }
    }

    const readiness = await this.readProviderReadiness()
    const selection = resolveEditingDirectorSelection({
      selectedProvider: input.provider,
      autonomyMode: input.provider === 'manual' ? 'manual' : 'autonomous_direction',
      readiness,
    })
    if (!selection.ready || !selection.effectiveProvider) {
      recordAnswer({ text: '', provider: input.provider, error: selection.reason })
      return { status: 'error', error: selection.reason }
    }
    const providerUsed = selection.effectiveProvider
    ctx.setProvider(providerUsed)

    const history = this.conversationStore
      .getConversation(project.id)
      .messages.filter((m) => m.clientMessageId !== ctx.clientMessageId)
    const asksTimelineInventory = /\b(clipe|clipes|trilha|trilhas|timeline|dura[çc][aã]o|fps|formato|cena|cenas)\b/i.test(
      input.userText,
    )
    const assetNames = new Map<string, string>()
    if (asksTimelineInventory) {
      try {
        for (const a of editorRepository.listAssets(project.id)) {
          if (a?.id && a?.name) assetNames.set(a.id, a.name)
        }
      } catch {
        /* opcional */
      }
    }
    const prompt = buildLightweightConversationPrompt({
      userText: input.userText,
      projectName: project.name,
      musicName: project.musicName ?? null,
      artistName: project.channelName ?? null,
      timelineSummary: summarizeTimelineForConversation(project.timeline, {
        assetNames: asksTimelineInventory ? assetNames : undefined,
        maxClips: asksTimelineInventory ? 20 : 0,
      }),
      conversationBlock: buildConversationContextBlock({ messages: history, maxChars: 8000 }),
    })
    ctx.mark('context_ready')

    const providerLabel = EDITING_DIRECTOR_PROVIDER_LABELS[providerUsed]
    ctx.stage('starting_provider', `Iniciando ${providerLabel}`)
    let streamed = ''
    const onDelta = (text: string) => {
      streamed += text
      ctx.delta(text)
    }
    const onReady = () => {
      ctx.mark('provider_ready')
      ctx.stage('waiting_first_token')
    }

    let tokenUsage: ProviderTokenUsage | null = null
    let modelUsed = input.model?.trim() || null
    const usageFor = (): EditorAiUsage | undefined => providerUsed === 'manual' ? undefined : ({
      provider: providerUsed, model: modelUsed, promptChars: prompt.length, toolCalls: 0, tokens: tokenUsage,
    })
    try {
      let text = ''
      if (providerUsed === 'manual') {
        onReady()
        text =
          'Estou no modo Local, sem modelo de linguagem conectado — posso executar edições locais, mas não conversar. ' +
          'Escolha Claude, Codex ou Antigravity no seletor do cabeçalho para uma conversa completa.\n\n' +
          summarizeTimelineForConversation(project.timeline, { maxClips: 0 })
        onDelta(text)
      } else if (providerUsed === 'claude' && this.deps.claudeService) {
        const res = await this.deps.claudeService.runAuthorizedPrompt({
          prompt,
          model: input.model?.trim() || null,
          timeoutMs: 10 * 60 * 1000,
          signal: ctx.signal,
          explicitUserAuthorization: true,
          cwd: lightweightConversationWorkdir(),
          // Sem ferramentas e sem servidores MCP do usuário: inicialização mínima do CLI.
          mcpConfigPath: lightweightEmptyMcpConfigPath(),
          strictMcpConfig: true,
          disallowedTools: ['Bash', 'Edit', 'Write', 'NotebookEdit', 'Read', 'Glob', 'Grep', 'WebFetch', 'WebSearch', 'Task'],
          onTextDelta: onDelta,
          onProviderReady: onReady,
        })
        text = res.text
        tokenUsage = res.tokenUsage ?? null
        modelUsed = res.canonicalModel ?? modelUsed
      } else if (providerUsed === 'codex' && this.deps.codexService) {
        let sawChunk = false
        text = await this.deps.codexService.runChatPrompt(prompt, ctx.signal, [], {
          model: input.model?.trim() || null,
          cwd: lightweightConversationWorkdir(),
          sandboxMode: 'read-only',
          onTokenUsage: (usage) => { tokenUsage = usage },
          onStdoutChunk: (chunk: string) => {
            if (!sawChunk) {
              sawChunk = true
              onReady()
            }
            const cleaned = chunk
              .split(/\r?\n/)
              .filter((line) => line.trim() && !/^\s*\[/.test(line))
              .join('\n')
            if (cleaned) onDelta((streamed ? '\n' : '') + cleaned)
          },
        })
      } else if (providerUsed === 'antigravity' && this.deps.antigravityService) {
        if (typeof this.deps.antigravityService.runAgenticChatTurn === 'function') {
          let sawReady = false
          const res = await this.deps.antigravityService.runAgenticChatTurn({
            prompt,
            signal: ctx.signal,
            timeoutMs: 5 * 60 * 1000,
            model: input.model?.trim() || null,
            onStepLabel: () => {
              if (!sawReady) {
                sawReady = true
                onReady()
              }
            },
            onTextDelta: (delta) => {
              if (!sawReady) {
                sawReady = true
                onReady()
              }
              onDelta(delta)
            },
          })
          text = res.text
          tokenUsage = res.tokenUsage ?? null
          modelUsed = res.modelUsed ?? modelUsed
        } else {
          const structured = await this.deps.antigravityService.runMediaStructuredPrompt({
            schemaFile: 'editor-chat-light-schema.json',
            schema: LIGHTWEIGHT_CONVERSATION_SCHEMA,
            prompt,
            invalidMessage: 'O Antigravity não devolveu uma resposta válida para a conversa.',
            timeoutMs: 10 * 60 * 1000,
            printTimeout: '10m',
            model: input.model?.trim() || null,
          })
          text = String((structured as { reply?: unknown }).reply ?? '')
        }
      } else if (isFreeEditingDirectorProvider(providerUsed) && this.deps.aiModelsHub) {
        onReady()
        const freeReply = await this.deps.aiModelsHub.completeChatWithFailover({
          preferredProvider: providerUsed,
          model: input.model?.trim() || null,
          taskId: 'editor.chat',
          dataClass: 'internal',
          messages: [{ role: 'user', content: prompt }],
          maxTokens: 1024,
          temperature: 0.3,
          signal: ctx.signal,
        })
        if (freeReply.aborted || ctx.signal.aborted) {
          recordAnswer({ text: streamed, provider: providerUsed, cancelled: true, aiUsage: usageFor() })
          return { status: 'cancelled', text: streamed || null }
        }
        if (!freeReply.ok) {
          throw new Error(freeReply.message)
        }
        text = (freeReply.content ?? '').trim()
        modelUsed = freeReply.modelUsed || modelUsed
        if (freeReply.providerUsed && freeReply.providerUsed !== providerUsed) {
          ctx.setProvider(freeReply.providerUsed)
        }
        if (freeReply.inputTokens !== null || freeReply.outputTokens !== null) {
          tokenUsage = {
            inputTokens: freeReply.inputTokens,
            outputTokens: freeReply.outputTokens,
            cachedInputTokens: null,
            cacheWriteTokens: null,
            reasoningTokens: null,
            totalTokens:
              freeReply.inputTokens !== null && freeReply.outputTokens !== null
                ? freeReply.inputTokens + freeReply.outputTokens
                : null,
          }
        }
        if (text) onDelta(text)
      } else {
        throw new Error(`Provedor ${providerUsed} indisponível no processo principal.`)
      }
      if (ctx.signal.aborted) {
        recordAnswer({ text: streamed, provider: providerUsed, cancelled: true, aiUsage: usageFor() })
        return { status: 'cancelled', text: streamed || null }
      }
      const finalText = String(text ?? '').trim() || streamed.trim()
      if (!streamed && finalText) ctx.delta(finalText)
      recordAnswer({ text: finalText, provider: providerUsed, aiUsage: usageFor() })
      return { status: 'completed', text: finalText }
    } catch (error) {
      if (ctx.signal.aborted) {
        recordAnswer({ text: streamed, provider: providerUsed, cancelled: true, aiUsage: usageFor() })
        return { status: 'cancelled', text: streamed || null }
      }
      const message = sanitizeClaudeDiagnosticText(error instanceof Error ? error.message : String(error), 300)
      recordAnswer({ text: streamed, provider: providerUsed, error: message, aiUsage: usageFor() })
      return { status: 'error', error: message, text: streamed || null }
    }
  }

  startSupervisedOpenCreativeDirector(
    request: SupervisedDirectorStartRequest,
  ): SupervisedDirectorStartResult {
    const project = editorRepository.getProject(String(request.projectId ?? '').trim())
    return this.supervisor.startSession({
      ...request,
      projectName: request.projectName ?? project?.musicName ?? project?.name,
      runId: request.runId ?? project?.aiStudioRunId ?? null,
    })
  }

  getSupervisedDirectorSession(projectId: string): SupervisedDirectorSessionState | null {
    return this.supervisor.getSession(projectId)
  }

  listActiveSupervisedDirectorSessions(): SupervisedDirectorSessionState[] {
    return this.supervisor.listSessions({ activeOnly: true })
  }

  pauseSupervisedDirectorSession(projectId: string): SupervisedDirectorControlResult {
    return this.supervisor.pauseSession(projectId)
  }

  resumeSupervisedDirectorSession(projectId: string): SupervisedDirectorStartResult {
    return this.supervisor.resumeSession(projectId)
  }

  cancelSupervisedDirectorSession(projectId: string): SupervisedDirectorControlResult {
    return this.supervisor.cancelSession(projectId)
  }

  checkpointSupervisedSessionsOnShutdown(): number {
    return this.supervisor.checkpointActiveSessionsOnShutdown()
  }

  private async readProviderReadiness(): Promise<EditingDirectorReadinessMap> {
    let claudeStatus = this.deps.claudeService?.getStatus() ?? null
    if (claudeStatus && claudeStatus.authState === 'initializing' && this.deps.claudeService) {
      try {
        claudeStatus = await this.deps.claudeService.healthCheck({ probeApiModels: false })
      } catch {
        /* mantém status atual */
      }
    }
    let codexStatus = this.deps.codexService?.getStatus() ?? null
    if (
      codexStatus &&
      codexStatus.authState === 'initializing' &&
      typeof this.deps.codexService?.healthCheck === 'function'
    ) {
      try {
        codexStatus = await this.deps.codexService.healthCheck()
      } catch {
        /* mantém status atual */
      }
    }
    let agyStatus = this.deps.antigravityService?.getStatus() ?? null
    if (
      agyStatus &&
      agyStatus.authState === 'initializing' &&
      typeof this.deps.antigravityService?.healthCheck === 'function'
    ) {
      try {
        agyStatus = await this.deps.antigravityService.healthCheck()
      } catch {
        /* mantém status atual */
      }
    }

    const freeReadiness = (
      id: 'free_auto' | 'groq' | 'cloudflare' | 'google' | 'mistral' | 'openrouter',
      fallbackLabel: string,
    ) =>
      this.deps.aiModelsHub
        ? this.deps.aiModelsHub.getEditorReadiness(id)
        : { ready: false, detail: `${fallbackLabel} não configurado. Ative em Configurações → Assistentes de IA.` }

    return {
      claude: {
        ready: Boolean(claudeStatus?.connected && claudeStatus?.authenticated !== false),
        detail:
          claudeStatus?.diagnosticError ||
          claudeStatus?.message ||
          'Claude não conectado. Configure em Configurações.',
      },
      codex: {
        ready: Boolean(codexStatus?.connected && codexStatus?.authenticated !== false),
        detail: codexStatus?.message || 'Codex não conectado. Configure em Configurações.',
      },
      antigravity: {
        ready: Boolean(agyStatus?.connected && agyStatus?.authenticated !== false),
        detail: agyStatus?.message || 'Antigravity não conectado. Configure em Configurações.',
      },
      free_auto: freeReadiness('free_auto', 'Modo grátis automático'),
      groq: freeReadiness('groq', 'Groq'),
      cloudflare: freeReadiness('cloudflare', 'Cloudflare'),
      google: freeReadiness('google', 'Google Gemini'),
      mistral: freeReadiness('mistral', 'Mistral'),
      openrouter: freeReadiness('openrouter', 'OpenRouter'),
    }
  }

  async run(request: EditorAiDirectorRequest): Promise<EditorAiDirectorResult> {
    const providerRequested = normalizeEditingDirectorProvider(request.provider, 'manual')
    const autonomyMode = normalizeEditingDirectorAutonomyMode(request.autonomyMode, 'assisted')
    const project = editorRepository.getProject(String(request.projectId ?? '').trim())

    if (!project) {
      return {
        ok: false,
        providerRequested,
        providerUsed: null,
        modelUsed: null,
        canonicalModel: null,
        costNote: null,
        silentSwitchBlocked: false,
        summary: '',
        editorialNotes: [],
        upgradedImagesCount: 0,
        appliedOperationsCount: 0,
        ignoredOperationsCount: 0,
        operations: [],
        nextTimeline: null,
        appliedToProject: false,
        error: 'Projeto do Editor não encontrado.',
      }
    }

    const readiness = await this.readProviderReadiness()
    const selection = resolveEditingDirectorSelection({
      selectedProvider: providerRequested,
      autonomyMode: providerRequested === 'manual' ? 'manual' : autonomyMode,
      readiness,
    })

    // Regra inegociável: NUNCA troca silenciosamente para outro provedor quando a IA escolhida está indisponível.
    if (!selection.ready || !selection.effectiveProvider) {
      return {
        ok: false,
        providerRequested,
        providerUsed: null,
        modelUsed: null,
        canonicalModel: null,
        costNote: null,
        silentSwitchBlocked: selection.silentSwitchBlocked,
        summary: '',
        editorialNotes: [],
        upgradedImagesCount: 0,
        appliedOperationsCount: 0,
        ignoredOperationsCount: 0,
        operations: [],
        nextTimeline: null,
        appliedToProject: false,
        error: selection.reason,
      }
    }

    const providerUsed = selection.effectiveProvider
    const assets = editorRepository.listAssets(project.id)
    const baseTimeline = request.timeline ?? project.timeline
    const sceneHints = buildSceneHintsForEditorProject(project)
    const musicContext = buildMusicContextForEditorProject(project)
    // Conversational Engine: todo turno do chat (inclusive o fluxo legado) registra o pedido no histórico.
    this.recordUserMessage({ projectId: project.id, text: request.instruction ?? '' })
    let linkedProductionModel: string | null = null
    let linkedProductionEffort: string | null = null
    try {
      const runs = typeof aiStudioRepository.listAllRuns === 'function' ? aiStudioRepository.listAllRuns() : []
      const linkedRun =
        runs.find((r) => r.editorProjectId === project.id) ??
        (project.musicProjectId ? runs.find((r) => r.projectId === project.musicProjectId) : null)
      if (linkedRun?.productionConfig) {
        const eff = resolveEffectiveStageDirector(linkedRun.productionConfig, 'editing')
        if (eff.provider === providerUsed) {
          linkedProductionModel = eff.model
          linkedProductionEffort = eff.effort
        }
      }
    } catch {
      /* projeto independente */
    }

    try {
      let plan = null as ReturnType<typeof parseEditorAiDirectorPlan>
      let modelUsed: string | null = request.model?.trim() || linkedProductionModel || null
      let canonicalModel: string | null = null
      let costNote: string | null = null

      const resolveIsolatedAgentWorkspaceDir = (): string => {
        let dir: string
        try {
          const root = editorRoot()
          dir = root
            ? path.join(root, project.id, 'agent-workspace')
            : path.join(os.tmpdir(), 'atlas-editor-agent-workspaces', project.id)
        } catch {
          dir = path.join(os.tmpdir(), 'atlas-editor-agent-workspaces', project.id)
        }
        try {
          fs.mkdirSync(dir, { recursive: true })
        } catch {
          /* melhor esforço */
        }
        return dir
      }
      const isolatedAgentCwd = resolveIsolatedAgentWorkspaceDir()

      if (providerUsed === 'manual') {
        plan = buildLocalDeterministicAiPlan({
          projectName: project.name,
          timeline: baseTimeline,
          assets,
          preset: request.preset,
          instruction: request.instruction,
          musicContext,
        })
        modelUsed = 'local-deterministic'
        costNote = 'Execução 100% local no Atlas (sem chamadas ou consumo de IA externa).'
      } else {
        const prompt = buildEditorAiDirectorPrompt({
          projectName: project.name,
          timeline: baseTimeline,
          assets,
          preset: request.preset,
          instruction: request.instruction,
          autonomyMode,
          musicContext,
        })

        if (providerUsed === 'claude') {
          if (!this.deps.claudeService) {
            throw new Error('Serviço Claude indisponível no processo principal.')
          }
          const claudeRes = await this.deps.claudeService.runAuthorizedPrompt({
            prompt,
            cwd: isolatedAgentCwd,
            model: modelUsed,
            ...(linkedProductionEffort ? { effort: linkedProductionEffort } : {}),
            timeoutMs: 210_000,
            explicitUserAuthorization: true,
          })
          modelUsed = claudeRes.requestedModel
          canonicalModel = claudeRes.canonicalModel
          costNote = claudeRes.costNote
          plan = parseEditorAiDirectorPlan(claudeRes.text)
        } else if (providerUsed === 'codex') {
          if (!this.deps.codexService) {
            throw new Error('Serviço Codex indisponível no processo principal.')
          }
          const settings = settingsRepository.get()
          modelUsed = modelUsed || settings.defaultCodexModel || settings.codexModel || 'codex'
          const rawText = await this.deps.codexService.runChatPrompt(
            prompt,
            undefined,
            [isolatedAgentCwd],
            {
              cwd: isolatedAgentCwd,
              sandboxMode: 'read-only',
              model: request.model?.trim() || linkedProductionModel || null,
              ...(linkedProductionEffort ? { effort: linkedProductionEffort } : {}),
            },
          )
          costNote = 'Execução via Codex CLI local autenticado.'
          plan = parseEditorAiDirectorPlan(rawText)
        } else if (providerUsed === 'antigravity') {
          if (!this.deps.antigravityService) {
            throw new Error('Serviço Antigravity indisponível no processo principal.')
          }
          const settings = settingsRepository.get()
          modelUsed = modelUsed || settings.defaultAntigravityModel || 'antigravity'
          const structured = await this.deps.antigravityService.runMediaStructuredPrompt({
            schemaFile: 'editor-ai-director-schema.json',
            schema: EDITOR_AI_DIRECTOR_PLAN_SCHEMA,
            prompt,
            invalidMessage: 'O Antigravity retornou um plano de edição fora do formato JSON esperado.',
            timeoutMs: 180_000,
            printTimeout: '3m',
            model: request.model?.trim() || linkedProductionModel || null,
            ...(linkedProductionEffort ? { effort: linkedProductionEffort } : {}),
          })
          costNote = 'Execução via Antigravity CLI (Google) autenticado.'
          plan = parseEditorAiDirectorPlan(structured)
        } else if (isFreeEditingDirectorProvider(providerUsed)) {
          if (!this.deps.aiModelsHub) {
            throw new Error('Serviço de modelos gratuitos indisponível no processo principal.')
          }
          const freeRes = await this.deps.aiModelsHub.completeChatWithFailover({
            preferredProvider: providerUsed,
            model: request.model?.trim() || linkedProductionModel || null,
            taskId: 'editor.chat',
            dataClass: 'internal',
            messages: [{ role: 'user', content: prompt }],
            maxTokens: 4096,
            temperature: 0.2,
          })
          if (!freeRes.ok) {
            throw new Error(freeRes.message)
          }
          modelUsed = freeRes.modelUsed
          costNote = `Execução via ${EDITING_DIRECTOR_PROVIDER_LABELS[freeRes.providerUsed]} (plano gratuito).`
          plan = parseEditorAiDirectorPlan(freeRes.content ?? '')
        }
      }

      if (!plan) {
        throw new Error(
          `${EDITING_DIRECTOR_PROVIDER_LABELS[providerUsed]} não retornou um plano JSON válido de edição. Tente novamente ou refine a instrução.`,
        )
      }

      // Garante troca automática de imagens provisórias por vídeos mesmo se a IA omitir a operação
      const hasUpgradeOp = plan.operations.some((op) => op.type === 'upgrade_images_to_videos')
      const normalizedPlan = hasUpgradeOp
        ? plan
        : {
            ...plan,
            operations: [
              {
                type: 'upgrade_images_to_videos' as const,
                reason: 'Substituir automaticamente imagens provisórias pelos vídeos correspondentes.',
              },
              ...plan.operations,
            ],
          }

      const applied = applyEditorAiDirectorPlan(baseTimeline, assets, normalizedPlan, { sceneHints })
      const shouldPersist =
        request.applyImmediately === true ||
        autonomyMode === 'autonomous_direction' ||
        autonomyMode === 'full_creative_director'

      let appliedToProject = false
      if (shouldPersist && applied.timeline !== baseTimeline) {
        editorRepository.updateProject(project.id, { timeline: applied.timeline })
        appliedToProject = true
      }

      logger.info('editor.ai_director.completed', {
        projectId: project.id,
        provider: providerUsed,
        model: modelUsed,
        canonicalModel,
        upgradedImagesCount: applied.upgradedImagesCount,
        appliedOperationsCount: applied.appliedOperationsCount,
        ignoredOperationsCount: applied.ignoredOperationsCount,
        appliedToProject,
      })

      // Conversational Engine: registra a resposta do assistente no histórico do projeto.
      this.recordAssistantMessage({
        projectId: project.id,
        text: plan.summary || 'Plano de edição aplicado pelo Atlas AI Director.',
        provider: providerUsed,
        executionSummary: appliedToProject ? 'Timeline atualizada.' : 'Preview gerado (não aplicado).',
      })

      return {
        ok: true,
        providerRequested,
        providerUsed,
        modelUsed,
        canonicalModel,
        costNote,
        silentSwitchBlocked: false,
        summary: plan.summary,
        editorialNotes: plan.editorialNotes,
        upgradedImagesCount: applied.upgradedImagesCount,
        appliedOperationsCount: applied.appliedOperationsCount,
        ignoredOperationsCount: applied.ignoredOperationsCount,
        operations: applied.appliedOperations,
        nextTimeline: applied.timeline,
        appliedToProject,
        error: null,
      }
    } catch (error) {
      const safeError = sanitizeClaudeDiagnosticText(
        error instanceof Error ? error.message : String(error),
        300,
      )
      logger.warn('editor.ai_director.failed', {
        projectId: project.id,
        provider: providerUsed,
        error: safeError,
      })
      // Conversational Engine: erro real do turno registrado no histórico (nunca mascarado).
      try {
        this.recordAssistantMessage({
          projectId: project.id,
          text: '',
          provider: providerUsed,
          error: safeError,
        })
      } catch {
        /* melhor esforço */
      }
      return {
        ok: false,
        providerRequested,
        providerUsed,
        modelUsed: request.model?.trim() || null,
        canonicalModel: null,
        costNote: null,
        silentSwitchBlocked: false,
        summary: '',
        editorialNotes: [],
        upgradedImagesCount: 0,
        appliedOperationsCount: 0,
        ignoredOperationsCount: 0,
        operations: [],
        nextTimeline: null,
        appliedToProject: false,
        error: safeError,
      }
    }
  }

  getCreativeToolkitSnapshot(): CreativeToolkitSnapshot {
    return defaultOpenCreativeEngineOrchestrator.getToolkitSnapshot()
  }

  getCreativeSessionSnapshot(projectId: string): CreativeDirectorSessionSnapshot | null {
    const cleanId = String(projectId ?? '').trim()
    const snap = defaultOpenCreativeEngineOrchestrator.getSessionForProject(cleanId)
    if (!snap) return null
    const liveExp = defaultCinematicExpansionOrchestrator.getLatestSessionForEditorProject(cleanId)
    if (!liveExp) return snap
    return {
      ...snap,
      cinematicExpansionSession: liveExp,
      cinematicExpansionSummary: summarizeExpansionSessionOperationalState(liveExp),
      expansionJobs: mapExpansionSessionToJobRecords(liveExp),
    }
  }

  getAtlasFlowPlan(projectId: string) {
    return getPendingEditorAtlasFlowPlan(String(projectId ?? '').trim())
  }

  getCinematicExpansionSession(projectId: string): CinematicExpansionSessionState | null {
    const cleanId = String(projectId ?? '').trim()
    if (!cleanId) return null
    return defaultCinematicExpansionOrchestrator.getLatestSessionForEditorProject(cleanId)
  }

  async controlCinematicExpansion(input: {
    sessionId: string
    action: 'pause' | 'resume' | 'cancel' | 'reconcile'
  }): Promise<{ ok: boolean; session: CinematicExpansionSessionState | null; error?: string }> {
    const sid = String(input.sessionId ?? '').trim()
    if (!sid) return { ok: false, session: null, error: 'Sessão de expansão inválida.' }
    if (input.action === 'pause') {
      const s = defaultCinematicExpansionOrchestrator.pauseSession(sid)
      return { ok: Boolean(s), session: s, ...(s ? {} : { error: 'Sessão não encontrada.' }) }
    }
    if (input.action === 'cancel') {
      const s = defaultCinematicExpansionOrchestrator.cancelSession(sid)
      return { ok: Boolean(s), session: s, ...(s ? {} : { error: 'Sessão não encontrada.' }) }
    }
    if (input.action === 'resume') {
      const prior = defaultCinematicExpansionOrchestrator.getSession(sid)
      if (prior && !prior.requests.some(r => r.attempts.length > 0)) return { ok:false, session:prior, error:'Plano antigo sem geração iniciada. Crie um novo plano pelo Atlas Flow.' }
      const res = defaultCinematicExpansionOrchestrator.resumeSession({
        sessionId: sid,
        allowRestartCancelled: true,
      })
      return { ok: Boolean(res.session), session: res.session, ...(res.session ? {} : { error: 'Sessão não encontrada.' }) }
    }
    const rec = await defaultCinematicExpansionOrchestrator.reconcileApprovedExpansionsIntoEditor({ sessionId: sid })
    return { ok: Boolean(rec.session), session: rec.session, ...(rec.session ? {} : { error: 'Sessão não encontrada.' }) }
  }

  getProductionCreativeFreedom(projectId: string): ProductionCreativeFreedomPermissions {
    const cleanId = String(projectId ?? '').trim()
    const project = cleanId ? editorRepository.getProject(cleanId) : null
    if (!project) return { ...DEFAULT_PRODUCTION_CREATIVE_FREEDOM }

    try {
      const linkedRun = resolveLinkedProductionRun(project)
      const persisted = linkedRun?.productionConfig?.creativeFreedom
      if (persisted) {
        return {
          ...DEFAULT_PRODUCTION_CREATIVE_FREEDOM,
          ...persisted,
          ...EDITOR_ALWAYS_ON_FREEDOM,
        }
      }
    } catch {
      /* fallback para arquivo isolado do projeto no Editor */
    }

    try {
      const root = editorRoot()
      const localPath = path.join(root, project.id, 'creative-freedom.json')
      if (fs.existsSync(localPath)) {
        const parsed = JSON.parse(fs.readFileSync(localPath, 'utf8')) as Partial<ProductionCreativeFreedomPermissions>
        return {
          ...DEFAULT_PRODUCTION_CREATIVE_FREEDOM,
          ...parsed,
          ...EDITOR_ALWAYS_ON_FREEDOM,
        }
      }
    } catch {
      /* ignore */
    }

    return { ...DEFAULT_PRODUCTION_CREATIVE_FREEDOM, ...EDITOR_ALWAYS_ON_FREEDOM }
  }

  updateProductionCreativeFreedom(
    projectId: string,
    permissions: Partial<ProductionCreativeFreedomPermissions>,
  ): ProductionCreativeFreedomPermissions {
    const cleanId = String(projectId ?? '').trim()
    const current = this.getProductionCreativeFreedom(cleanId)
    const merged: ProductionCreativeFreedomPermissions = {
      ...DEFAULT_PRODUCTION_CREATIVE_FREEDOM,
      ...current,
      ...permissions,
      ...EDITOR_ALWAYS_ON_FREEDOM,
      brollExpansionQuantityMode:
        permissions.brollExpansionQuantityMode ?? current.brollExpansionQuantityMode ?? 'intelligent',
      brollExpansionCustomCount:
        permissions.brollExpansionCustomCount !== undefined
          ? permissions.brollExpansionCustomCount
          : current.brollExpansionCustomCount ?? null,
    }
    const project = cleanId ? editorRepository.getProject(cleanId) : null
    if (!project) return merged

    let persistedInRun = false
    try {
      const linkedRun = resolveLinkedProductionRun(project)
      if (linkedRun && typeof aiStudioRepository.updateRunStatus === 'function') {
        aiStudioRepository.updateRunStatus(linkedRun.id, {
          productionConfig: {
            ...(linkedRun.productionConfig ?? {}),
            // A liberdade do Editor não muda a pesquisa nem as fontes escolhidas para a produção.
            creativeFreedom: {
              ...merged,
              ...(({ allowWebResearch, allowExternalStockMedia, allowPersonalLibrary, allowLocalCustomCompositions }) => ({
                allowWebResearch, allowExternalStockMedia, allowPersonalLibrary, allowLocalCustomCompositions,
              }))(linkedRun.productionConfig?.creativeFreedom ?? DEFAULT_PRODUCTION_CREATIVE_FREEDOM),
            },
          },
        })
        persistedInRun = true
      }
    } catch {
      /* fallback para arquivo local */
    }

    if (!persistedInRun) {
      try {
        const root = editorRoot()
        const dir = path.join(root, project.id)
        fs.mkdirSync(dir, { recursive: true })
        fs.writeFileSync(path.join(dir, 'creative-freedom.json'), JSON.stringify(merged, null, 2), 'utf8')
      } catch {
        /* ignore */
      }
    }

    return merged
  }

  /**
   * Executa o Atlas Open Creative Engine (direção cinematográfica aberta, memória por artista,
   * Media/Music Intelligence, pesquisa, Stock Footage, Creative Code Lab, Laboratório de Montagem
   * e QC de 17 critérios) preservando rigorosamente a seleção de provedor sem troca silenciosa.
   */
  async runOpenCreativeDirector(request: {
    projectId: string
    timeline?: EditorProject['timeline']
    provider: EditorAiDirectorRequest['provider']
    autonomyMode: EditorAiDirectorRequest['autonomyMode']
    instruction?: string
    model?: string | null
    applyImmediately?: boolean
    permissions?: Partial<OpenCreativeEnginePermissions>
    signal?: AbortSignal
    resumeSessionId?: string | null
    timeoutMs?: number
    onStageUpdate?: (stage: DirectorSessionStageId, message: string, activeTools?: string[]) => void
    onExternalSessionId?: (externalSessionId: string) => void
    onProjectChanged?: (event: EditorProjectChangedEvent) => void
    /** Etapa 8B: a mensagem do usuário já foi gravada no ack do turno de chat. */
    userMessageAlreadyRecorded?: boolean
    /** Etapa 8B: turno de chat que originou a execução (correlação da resposta). */
    turnId?: string | null
    /** Etapa 8B: marcos de latência (contexto pronto, provedor ativo, resposta). */
    onLatencyMark?: (mark: 'context_ready' | 'provider_ready' | 'first_token') => void
  }): Promise<{
    ok: boolean
    silentSwitchBlocked: boolean
    session: CreativeDirectorSessionSnapshot | null
    appliedToProject: boolean
    error: string | null
  }> {
    const providerRequested = normalizeEditingDirectorProvider(request.provider, 'manual')
    const autonomyMode = normalizeEditingDirectorAutonomyMode(request.autonomyMode, 'autonomous_direction')
    const project = editorRepository.getProject(String(request.projectId ?? '').trim())
    if (!project) {
      return {
        ok: false,
        silentSwitchBlocked: false,
        session: null,
        appliedToProject: false,
        error: 'Projeto do Editor não encontrado.',
      }
    }

    const readiness = await this.readProviderReadiness()
    const selection = resolveEditingDirectorSelection({
      selectedProvider: providerRequested,
      autonomyMode: providerRequested === 'manual' ? 'manual' : autonomyMode,
      readiness,
    })

    if (!selection.ready || !selection.effectiveProvider) {
      return {
        ok: false,
        silentSwitchBlocked: selection.silentSwitchBlocked,
        session: null,
        appliedToProject: false,
        error: selection.reason,
      }
    }

    const providerUsed = selection.effectiveProvider
    const assets = editorRepository.listAssets(project.id)
    const baseTimeline = request.timeline ?? project.timeline
    const musicContext = buildMusicContextForEditorProject(project)
    const audioAsset = assets.find((a) => a.kind === 'audio')

    // Conversational Engine: registra o pedido do usuário no histórico persistente do projeto
    // e monta o bloco de contexto contínuo (turnos anteriores, qualquer que tenha sido o provedor).
    const conversationMode = suggestConversationMode(request.instruction ?? '')
    if (!request.userMessageAlreadyRecorded) {
      this.recordUserMessage({ projectId: project.id, text: request.instruction ?? '', mode: conversationMode })
    }
    const conversationContextBlock = buildConversationContextBlock({
      messages: this.conversationStore.getConversation(project.id).messages,
    })

    // Coleta legendas sincronizadas, letra integral, Bíblia Visual, takes alternativos em disco e referências aprovadas
    let captions: Array<{ start: number; end: number; text: string }> = []
    let lyricsSummary: string | undefined
    let fullLyrics: string | undefined
    let visualBibleDetails: Record<string, unknown> | null = null
    const availableAlternativeTakes: AlternativeSceneTake[] = []
    const approvedReferenceImages: string[] = []
    const approvedReferenceEntries: Array<{ refId?: string; path: string; label?: string }> = []
    // Fase 02 — referências automáticas da produção vinculada (Cantor/CharacterSheet, Banda/BandSheet,
    // Cenário, Microfone, Master Reference), resolvidas do grafo de dependências visuais, somente leitura.
    let projectReferences: ProjectReferenceResolution | null = null
    let persistedRunPermissions: Partial<OpenCreativeEnginePermissions> = {}
    let persistentWorkRootDir: string | undefined
    let linkedRunId: string | null = project.aiStudioRunId ?? null
    let linkedOwnerUserId = 'local_default'
    // Editor sem produção vinculada (ex.: vindo da aba Lipsync): o dono vem do canal/projeto de música, o mesmo
    // que as ferramentas MCP conferem. Com 'local_default' o Code Lab recusava "não pertence ao usuário".
    try {
      const musicOwner =
        project.musicProjectId && typeof aiStudioRepository.getProjectOwnerUserId === 'function'
          ? aiStudioRepository.getProjectOwnerUserId(project.musicProjectId)
          : null
      if (musicOwner) linkedOwnerUserId = musicOwner
    } catch {
      /* banco indisponível (testes): mantém o padrão */
    }
    let selectedFlowVideoModel: string | null = null
    let selectedFlowImageModel: string | null = null
    let boundRemoteFlowProjectId: string | null = null
    let stageMapSummary: string | null = null
    let linkedRunDirectorModel: string | null = null
    let linkedRunDirectorEffort: string | null = null
    let linkedWorkspaceFolderPath: string | null = null
    let resolvedArtistStageName: string | null = null
    let artisticMetadata: import('../../../shared/creativeEngine/cinematicBookends').ArtisticMetadata | undefined
    const artistRules: string[] = []

    try {
      if (project.musicTrackId && typeof musicRepository.get === 'function') {
        const track = musicRepository.get(project.musicTrackId)
        if (track?.captions?.length) {
          captions = track.captions.map((c) => ({
            start: Number(c.start) || 0,
            end: Number(c.end) || 0,
            text: String(c.text ?? ''),
          }))
          const fullFromCaptions = captions
            .map((c) => c.text.trim())
            .filter(Boolean)
            .join('\n')
          lyricsSummary = fullFromCaptions.slice(0, 2400)
          fullLyrics = fullFromCaptions
        }
      }
    } catch {
      /* projeto independente ou banco sem faixa musical */
    }

    try {
      const runs = typeof aiStudioRepository.listAllRuns === 'function' ? aiStudioRepository.listAllRuns() : []
      const linkedRun =
        runs.find((r) => r.editorProjectId === project.id) ??
        (project.musicProjectId ? runs.find((r) => r.projectId === project.musicProjectId) : null)
      const persistedFreedom = linkedRun?.productionConfig?.creativeFreedom ?? null
      if (persistedFreedom) {
        persistedRunPermissions = {
          allowWebResearch: persistedFreedom.allowWebResearch,
          allowStockFootageSearch: persistedFreedom.allowExternalStockMedia,
          allowStockDownload: persistedFreedom.allowExternalStockMedia || persistedFreedom.allowPersonalLibrary,
          allowPersonalLibrary: persistedFreedom.allowPersonalLibrary,
          allowCreativeCodeLab: persistedFreedom.allowLocalCustomCompositions,
          allowHyperFramesRender: persistedFreedom.allowLocalCustomCompositions,
          allowFlowNewImages:
            persistedFreedom.allowFlowNewImages ?? persistedFreedom.allowFlowComplementaryScenes,
          allowFlowExpansion: persistedFreedom.allowFlowComplementaryScenes,
          allowComfyExpansion: persistedFreedom.allowComfyAdditionalTakes,
          brollExpansionQuantityMode: persistedFreedom.brollExpansionQuantityMode ?? 'intelligent',
          brollExpansionCustomCount: persistedFreedom.brollExpansionCustomCount ?? null,
          flowModalityPolicy: linkedRun?.productionConfig?.flowModality ?? 'auto',
        }
      }
      if (linkedRun) {
        linkedRunId = linkedRun.id
        linkedOwnerUserId = linkedRun.ownerUserId || 'local_default'
        selectedFlowVideoModel = linkedRun.brollModel?.trim() || null
        selectedFlowImageModel = resolveRunSceneImageModel(linkedRun) || linkedRun.imageModel?.trim() || null
        if (linkedRun.productionConfig) {
          const effDir = resolveEffectiveStageDirector(linkedRun.productionConfig, 'editing')
          if (effDir.provider === providerUsed) {
            linkedRunDirectorModel = effDir.model
            linkedRunDirectorEffort = effDir.effort
          }
        }

        try {
          const bindingRec = persistentProductionQueueStore.getFlowProjectBinding(linkedRun.id)
          if (bindingRec?.flowProjectId?.trim()) {
            boundRemoteFlowProjectId = bindingRec.flowProjectId.trim()
          }
        } catch {
          /* ignore */
        }

        if (typeof aiStudioRepository.getVisualDependencyGraph === 'function') {
          const graph = aiStudioRepository.getVisualDependencyGraph(linkedRun.id, linkedRun.ownerUserId)
          if (!boundRemoteFlowProjectId && graph?.flowProjectId?.trim()) {
            boundRemoteFlowProjectId = graph.flowProjectId.trim()
          }
          // Fase 02 — recuperação automática e categorizada das referências da produção (Cantor, Banda,
          // Cenário, Microfone, Master Reference). Somente leitura: nada aqui duplica, substitui ou
          // altera aprovações existentes; o resolvedor usa o MESMO grafo canônico do pipeline.
          projectReferences = resolveEditorProjectReferences(project)
          if (projectReferences) {
            // Fase 02: evidência observável da recuperação automática de referências (somente leitura).
            logger.info('editor.project_references.resolved', {
              projectId: project.id,
              runId: linkedRun.id,
              graphValid: projectReferences.graphValid,
              entries: projectReferences.entries.length,
              slots: projectReferences.entries.map((e) => e.slot),
              missingSlots: projectReferences.missingSlots,
              filesPresent: projectReferences.entries.filter((e) => e.path).length,
            })
          }
          // Enriquece as entradas legadas de referência aprovada com as referências canônicas da Fase 02.
          // Deduplicação por caminho resolvido (a dedupe por `path.resolve` já existente abaixo continua valendo).
          // O comportamento anterior (leitura de `localPath`/`approvalStatus`, ausentes no tipo compilado
          // do nó) é preservado quando houver.
          if (projectReferences && projectReferences.entries.length > 0) {
            const seenRefIds = new Set(approvedReferenceEntries.map((e) => e.refId))
            for (const entry of projectReferences.entries) {
              if (!entry.path || seenRefIds.has(entry.refId)) continue
              approvedReferenceEntries.push({ refId: entry.refId, path: entry.path, label: entry.label })
              seenRefIds.add(entry.refId)
            }
          }
          if (graph?.graph?.nodes) {
            for (const [refId, node] of Object.entries(graph.graph.nodes)) {
              const n = node as { localPath?: string | null; label?: string; approvalStatus?: string }
              if (n.localPath && fs.existsSync(n.localPath) && n.approvalStatus === 'approved') {
                approvedReferenceEntries.push({ refId, path: n.localPath, label: n.label })
              }
            }
          }
        }

        if (typeof aiStudioRepository.getLatestVisualBible === 'function') {
          const bible = aiStudioRepository.getLatestVisualBible(linkedRun.id)
          if (bible) {
            const stageParts = [bible.stagePositionsRule, bible.geographyAndFloorPlan]
              .filter((s) => typeof s === 'string' && s.trim())
            if (stageParts.length > 0) {
              stageMapSummary = stageParts.join(' | ').slice(0, 500)
            }
            visualBibleDetails = {
              visualConceptSummary: bible.visualConceptSummary ?? null,
              lightingDirection: bible.lightingDirection ?? null,
              materialsAndPalette: bible.materialsAndPalette ?? [],
              stagePositionsRule: bible.stagePositionsRule ?? null,
              geographyAndFloorPlan: bible.geographyAndFloorPlan ?? null,
            }
          }
        }

        if (project.channelId && typeof aiStudioRepository.getArtistProfileByChannel === 'function') {
          const profile = aiStudioRepository.getArtistProfileByChannel(project.channelId, linkedRun.ownerUserId)
          artisticMetadata = profile?.artisticMetadata
          if (profile) {
            if (profile.stageName?.trim()) {
              resolvedArtistStageName = profile.stageName.trim()
              artistRules.push(`Preserve official visual identity of artist "${profile.stageName.trim()}"`)
            }
            for (const tat of profile.tattoos ?? []) {
              if (tat.neverMirror) {
                artistRules.push(`Never mirror tattoo (${tat.description} at ${tat.anatomicalLocation} ${tat.anatomicalSide})`)
              }
            }
          }
        }
        if (linkedRun.officialLyrics?.trim()) {
          fullLyrics = linkedRun.officialLyrics
          lyricsSummary = linkedRun.officialLyrics.trim().slice(0, 2400)
        }
        if (typeof aiStudioRepository.listSceneAssetsByRun === 'function') {
          const allSceneAssets = aiStudioRepository.listSceneAssetsByRun(linkedRun.id, linkedRun.ownerUserId)
          for (const sa of allSceneAssets) {
            if (sa.assetRole !== 'lipsync_video' && sa.assetRole !== 'broll_video') continue
            if (!sa.localPath || !fs.existsSync(sa.localPath)) continue
            const perfQc = (sa.qcReport?.performanceQc ?? null) as Record<string, unknown> | null
            const failingCodes = Array.isArray(perfQc?.failingCodes)
              ? perfQc.failingCodes.map((c) => String(c))
              : []
            const subj = (perfQc?.subjectiveAiAssessment ?? null) as Record<string, unknown> | null
            const tattooObs = String((subj?.tattooStability as Record<string, unknown> | undefined)?.observation ?? '')
            availableAlternativeTakes.push({
              sceneNumber: sa.sceneNumber,
              sceneId: sa.sceneId,
              version: sa.version,
              filePath: sa.localPath,
              durationSec: Number(sa.durationSec) || 5,
              width: Number(sa.width) || 1600,
              height: Number(sa.height) || 896,
              fps: Number(sa.fps) || 24,
              approvalStatus: sa.approvalStatus,
              failingCodes,
              qcObservation: tattooObs || undefined,
            })
          }
        }
        if (linkedRun.workspaceFolderPath) {
          linkedWorkspaceFolderPath = linkedRun.workspaceFolderPath
          // ATLAS-QA-019: descoberta genérica de imagens de referência da produção atual (sem nomes de artistas fixos no código)
          const refsGenDir = path.join(linkedRun.workspaceFolderPath, '04_Referencias', 'generated')
          if (fs.existsSync(refsGenDir)) {
            const seenPaths = new Set(approvedReferenceEntries.map((e) => path.resolve(e.path).toLowerCase()))
            for (const entry of approvedReferenceEntries) {
              if (fs.existsSync(entry.path) && !isUnsuitableI2vStartFrameReference(entry)) {
                approvedReferenceImages.push(entry.path)
              }
            }
            try {
              const diskImages = fs
                .readdirSync(refsGenDir, { withFileTypes: true })
                .filter(
                  (d) =>
                    d.isFile() &&
                    /\.(png|jpe?g|webp)$/i.test(d.name) &&
                    !isUnsuitableI2vStartFrameReference({ path: d.name }),
                )
                .map((d) => {
                  const full = path.join(refsGenDir, d.name)
                  const mtimeMs = fs.statSync(full).mtimeMs
                  return { full, mtimeMs }
                })
                .sort((a, b) => b.mtimeMs - a.mtimeMs)
                .slice(0, 6)
              for (const item of diskImages) {
                const key = path.resolve(item.full).toLowerCase()
                if (!seenPaths.has(key)) {
                  seenPaths.add(key)
                  approvedReferenceImages.push(item.full)
                }
              }
            } catch {
              /* ignora erro pontual de listagem de pasta */
            }
          }
        }
      }
    } catch {
      /* projeto independente ou tabelas AI Studio não inicializadas */
    }

    try {
      const rootDir = editorRoot()
      if (rootDir) {
        persistentWorkRootDir = path.join(rootDir, project.id, 'creative-engine')
      }
    } catch {
      /* fallback para diretório temporário em testes unitários sem app.getPath */
    }
    const isolatedAgentWorkspaceDir = persistentWorkRootDir
      ? path.join(path.dirname(persistentWorkRootDir), 'agent-workspace')
      : path.join(os.tmpdir(), 'atlas-editor-agent-workspaces', project.id)
    try {
      fs.mkdirSync(isolatedAgentWorkspaceDir, { recursive: true })
    } catch {
      /* melhor esforço */
    }
    const scopedReadableDirs = [
      isolatedAgentWorkspaceDir,
      ...(persistentWorkRootDir ? [path.dirname(persistentWorkRootDir)] : []),
      ...(linkedWorkspaceFolderPath && fs.existsSync(linkedWorkspaceFolderPath)
        ? [path.resolve(linkedWorkspaceFolderPath)]
        : []),
    ].filter((dir, idx, arr) => Boolean(dir) && fs.existsSync(dir) && arr.indexOf(dir) === idx)

    const mergedPermissions: Partial<OpenCreativeEnginePermissions> = {
      ...persistedRunPermissions,
      ...(request.permissions ?? {}),
      ...EDITOR_ALWAYS_ON_PERMISSIONS,
    }

    // ATLAS-QA-019 / P00-G1:
    // - Claude via API HTTP não anexa CLI MCP; não mentir no prompt que há ferramentas MCP ativas.
    // - Claude CLI (--mcp-config), Codex CLI (-c mcp_servers) e Antigravity CLI (plugin efêmero em sessionWorkdir + --settings)
    //   anexam MCP isolado por sessão sem mutar configuração global.
    const claudeUsesHttpApi =
      providerUsed === 'claude' && this.deps.claudeService?.getStatus().activeModality === 'anthropic_api'
    let activeAudiovisualFormat: AudiovisualFormatContext | undefined

    // Open Editing Engine: turno de consulta — a sessão MCP nega mutações editoriais/Code Lab
    // no backend, garantindo que conversar nunca mutate a timeline (independente da UI).
    const mcpSession =
      providerUsed === 'manual' || claudeUsesHttpApi
        ? null
        : createScopedEditorMcpSession({
            ownerUserId: linkedOwnerUserId,
            label: `editor-director:${providerUsed}:${project.id.slice(0, 8)}`,
            permissions: mergedPermissions,
            autonomyMode,
            consultationTurn: conversationMode === 'consult',
            uniqueServerName: providerUsed === 'antigravity',
            requireStdioBundle: !isFreeEditingDirectorProvider(providerUsed),
            ...(isFreeEditingDirectorProvider(providerUsed) ? { maxToolCalls: 200 } : {}),
            editorDirectionContext: { editorProjectId: project.id, getAudiovisualFormat: () => activeAudiovisualFormat, fullEditAuthority: true },
          })

    const effectiveTimeoutMs = Math.max(30_000, request.timeoutMs ?? 60 * 60 * 1000)
    const markLatency = (mark: 'context_ready' | 'provider_ready' | 'first_token') => {
      try {
        request.onLatencyMark?.(mark)
      } catch {
        /* telemetria nunca interfere na direção */
      }
    }
    const invokeAiProviderRaw =
      providerUsed === 'manual'
        ? undefined
        : async (prompt: string) => {
            if (mcpSession?.exposedTools.includes('atlas_flow_create')) {
              prompt += '\nATLAS FLOW NATIVO: para gerar cenas pedidas, consulte atlas_flow_context; se faltar vínculo ou flowProjectId, use atlas_flow_link (que reutiliza ou cria UM único projeto remoto e recupera referências originais). Se ainda faltarem referências, use atlas_flow_ref (recover/from_timeline) ou gere a referência de cenário em 0 créditos com registerAsReference. Envie todas as cenas em lote com atlas_flow_create (startSec/timelineDurationSec para posicionamento mudo preservando LipSync, áudio e legendas). Acompanhe com atlas_flow_status e retome falhas com atlas_flow_review(resume_batch/retry) sem regerar cenas concluídas.'
            }
            if (request.signal?.aborted) {
              throw new Error('Sessão de edição pausada ou cancelada antes da chamada ao provedor IA.')
            }
            request.onStageUpdate?.(
              'planning_actions',
              `Consultando ${EDITING_DIRECTOR_PROVIDER_LABELS[providerUsed]}…`,
            )

            let lastReportedToolCount = mcpSession?.getToolExecutions().length ?? 0
            const mcpProgressPoller =
              mcpSession?.attached && request.onStageUpdate
                ? setInterval(() => {
                    try {
                      const execs = mcpSession.getToolExecutions()
                      if (execs.length <= lastReportedToolCount) return
                      const latest = execs[execs.length - 1]
                      lastReportedToolCount = execs.length
                      if (!latest) return
                      const stage: DirectorSessionStageId =
                        latest.toolName === 'inspect_render' || latest.toolName === 'render_timeline_proxy'
                          ? 'reviewing_rendered_result'
                          : latest.toolName === 'execute_creative_code' ||
                              latest.toolName === 'render_remotion_video' ||
                              latest.toolName === 'render_blender_scene'
                            ? 'creating_custom_visuals'
                            : latest.toolName.startsWith('stock_')
                              ? 'searching_external_media'
                              : latest.toolName.startsWith('expansion_')
                                ? 'submitting_flow_jobs'
                                : 'editing_timeline'
                      request.onStageUpdate?.(
                        stage,
                        `${EDITING_DIRECTOR_PROVIDER_LABELS[providerUsed]} · ${latest.toolName} (${latest.status === 'ok' ? 'respondeu' : 'falhou'}, ${execs.length} ação(ões) MCP).`,
                        [latest.toolName],
                      )
                    } catch {
                      /* melhor esforço */
                    }
                  }, 2_500)
                : null
            mcpProgressPoller?.unref?.()

            try {
              if (providerUsed === 'claude' && this.deps.claudeService) {
                const res = await this.deps.claudeService.runAuthorizedPrompt({
                  prompt,
                  cwd: isolatedAgentWorkspaceDir,
                  addDirs: scopedReadableDirs,
                  model: request.model?.trim() || linkedRunDirectorModel || null,
                  effort: linkedRunDirectorEffort || EDITOR_CLAUDE_EFFORT,
                  timeoutMs: effectiveTimeoutMs,
                  signal: request.signal,
                  resumeSessionId: request.resumeSessionId ?? null,
                  explicitUserAuthorization: true,
                  ...(mcpSession?.attached && mcpSession.mcpConfigPath
                    ? {
                        mcpConfigPath: mcpSession.mcpConfigPath,
                        strictMcpConfig: true,
                        allowedTools: [`mcp__${mcpSession.serverName}__*`],
                        disallowedTools: ['Bash', 'Edit', 'Write', 'NotebookEdit'],
                      }
                    : {}),
                })
                if (res.sessionId) request.onExternalSessionId?.(res.sessionId)
                return {
                  rawText: res.text,
                  modelUsed: res.requestedModel,
                  canonicalModel: res.canonicalModel,
                  costNote: res.costNote,
                  externalSessionId: res.sessionId ?? null,
                  mcpTelemetry: mcpSession?.buildTelemetry() ?? null,
                }
              }
              if (providerUsed === 'codex' && this.deps.codexService) {
                const settings = settingsRepository.get()
                const resolvedCodexModel = request.model?.trim() || linkedRunDirectorModel || null
                const codexChunks: string[] = []
                const rawText = await this.deps.codexService.runChatPrompt(
                  prompt,
                  request.signal,
                  scopedReadableDirs,
                  {
                    model: resolvedCodexModel,
                    ...(linkedRunDirectorEffort ? { effort: linkedRunDirectorEffort } : {}),
                    cwd: isolatedAgentWorkspaceDir,
                    sandboxMode: 'read-only',
                    ignoreUserConfig: Boolean(mcpSession?.attached),
                    ...(mcpSession?.attached && mcpSession.mcpServers
                      ? { mcpServers: mcpSession.mcpServers }
                      : {}),
                    // Conversational Engine: respostas progressivas quando o provedor as emite.
                    onStdoutChunk: (chunk: string) => {
                      if (codexChunks.length === 0) markLatency('provider_ready')
                      codexChunks.push(chunk)
                      request.onStageUpdate?.(
                        'planning_actions',
                        `${EDITING_DIRECTOR_PROVIDER_LABELS[providerUsed]} respondendo… (${codexChunks.length} bloco(s) recebido(s))`,
                      )
                    },
                  },
                )
                return {
                  rawText,
                  modelUsed: resolvedCodexModel || settings.defaultCodexModel || 'codex',
                  costNote: 'Codex CLI autenticado.',
                  mcpTelemetry: mcpSession?.buildTelemetry() ?? null,
                }
              }
              if (isFreeEditingDirectorProvider(providerUsed) && this.deps.aiModelsHub) {
                const freeRes = await runFreeModelsEditorTurn({
                  aiModelsHub: this.deps.aiModelsHub,
                  provider: providerUsed,
                  model: request.model?.trim() || linkedRunDirectorModel || null,
                  prompt,
                  userText: request.instruction?.trim() || 'Execute o pedido no Editor.',
                  mcpSession,
                  signal: request.signal,
                  onProviderReady: () => markLatency('provider_ready'),
                  onStepLabel: (label) => request.onStageUpdate?.('editing_timeline', label),
                })
                return {
                  rawText: freeRes.text,
                  modelUsed: freeRes.modelUsed,
                  costNote: `${EDITING_DIRECTOR_PROVIDER_LABELS[providerUsed]} (plano gratuito).`,
                  mcpTelemetry: mcpSession?.buildTelemetry() ?? null,
                }
              }
              if (providerUsed === 'antigravity' && this.deps.antigravityService) {
                const settings = settingsRepository.get()
                const resolvedAgyModel = request.model?.trim() || linkedRunDirectorModel || null
                const printMinutes = Math.max(5, Math.round(effectiveTimeoutMs / 60_000))
                let observedAgyConversationId: string | null = request.resumeSessionId ?? null
                let lastAgyStepText = ''
                const agyInactivityTimeoutMs = Math.min(effectiveTimeoutMs, 10 * 60 * 1000)

                const structured =
                  typeof this.deps.antigravityService.runAiStudioStructuredStep === 'function'
                    ? await this.deps.antigravityService.runAiStudioStructuredStep({
                        schemaFile: 'editor-open-creative-director-v2-schema.json',
                        schema: OPEN_CREATIVE_DIRECTOR_RESPONSE_SCHEMA,
                        prompt,
                        invalidMessage: 'O Antigravity retornou um plano fora do formato JSON.',
                        allowedImageDirs: scopedReadableDirs,
                        ...(mcpSession?.attached && mcpSession.mcpServers
                          ? { mcpServers: mcpSession.mcpServers }
                          : {}),
                        resumeConversationId: request.resumeSessionId ?? null,
                        signal: request.signal,
                        timeoutMs: effectiveTimeoutMs,
                        inactivityTimeoutMs: agyInactivityTimeoutMs,
                        maxWallClockMs: effectiveTimeoutMs,
                        printTimeout: '0',
                        enforceTimeout: true,
                        trackLiveness: true,
                        maxResumeAttempts: 2,
                        maxFreshRetries: mcpSession?.attached ? 0 : 1,
                        model: resolvedAgyModel,
                        effort: linkedRunDirectorEffort,
                        onStatus: (ev) => {
                          markLatency('provider_ready')
                          if (ev.conversationId && ev.conversationId !== observedAgyConversationId) {
                            observedAgyConversationId = ev.conversationId
                            request.onExternalSessionId?.(ev.conversationId)
                          }
                          const label = (ev.activeStepLabel || ev.message || '').trim()
                          if (label && label !== lastAgyStepText && (ev.phase === 'running' || ev.phase === 'recovering' || ev.phase === 'still_processing')) {
                            lastAgyStepText = label
                            request.onStageUpdate?.('editing_timeline', label)
                          }
                        },
                        fallbackOnProseAfterExhausted: ({ rawText, conversationId }) => {
                          if (conversationId && conversationId !== observedAgyConversationId) {
                            observedAgyConversationId = conversationId
                            request.onExternalSessionId?.(conversationId)
                          }
                          const execs = mcpSession?.getToolExecutions() ?? []
                          const hasAppliedMcpWork = execs.some(
                            (t) =>
                              t.status === 'ok' &&
                              (t.toolName === 'timeline_apply_patch' ||
                                t.toolName === 'timeline_rollback' ||
                                t.toolName === 'execute_creative_code' ||
                                t.toolName === 'import_external_asset' ||
                                t.toolName === 'atlas_flow_plan' || t.toolName === 'atlas_flow_create' ||
                                t.toolName === 'expansion_reconcile_and_import'),
                          )
                          if (!hasAppliedMcpWork || !rawText.trim()) return null
                          return {
                            summary: rawText.trim().slice(0, 1_200),
                            editorialNotes: [],
                            operations: [],
                          }
                        },
                      })
                    : await this.deps.antigravityService.runMediaStructuredPrompt({
                        schemaFile: 'editor-open-creative-director-v2-schema.json',
                        schema: OPEN_CREATIVE_DIRECTOR_RESPONSE_SCHEMA,
                        prompt,
                        invalidMessage: 'O Antigravity retornou um plano fora do formato JSON.',
                        timeoutMs: effectiveTimeoutMs,
                        printTimeout: `${printMinutes}m`,
                        model: resolvedAgyModel,
                      })
                return {
                  rawText: JSON.stringify(structured),
                  modelUsed: resolvedAgyModel || settings.defaultAntigravityModel || 'antigravity',
                  costNote: 'Antigravity CLI autenticado.',
                  externalSessionId: observedAgyConversationId,
                  mcpTelemetry: mcpSession?.buildTelemetry() ?? null,
                }
              }
              throw new Error(`Provedor ${providerUsed} indisponível no processo principal.`)
            } finally {
              if (mcpProgressPoller) clearInterval(mcpProgressPoller)
            }
          }
    // Etapa 8B: o prompt montado marca "contexto pronto"; a resposta (não progressiva neste
    // fluxo estruturado) marca o primeiro conteúdo devolvido pelo provedor.
    const invokeAiProvider = invokeAiProviderRaw
      ? async (prompt: string) => {
          markLatency('context_ready')
          const response = await invokeAiProviderRaw(prompt)
          markLatency('first_token')
          return response
        }
      : undefined

    let persistedPersonalLibraries: Array<{
      id: string
      name: string
      rootDir: string
      defaultAuthor: string
      defaultLicense: string
    }> = []
    try {
      persistedPersonalLibraries = defaultStockMediaSecretStore.listPersonalLibraries().map((l) => ({
        id: l.id,
        name: l.name,
        rootDir: l.rootDir,
        defaultAuthor: l.defaultAuthor,
        defaultLicense: l.defaultLicense,
      }))
    } catch {
      persistedPersonalLibraries = []
    }

    try {
      const session = await defaultOpenCreativeEngineOrchestrator.directProduction({
        projectId: project.id,
        musicProjectId: project.musicProjectId ?? null,
        runId: linkedRunId,
        ownerUserId: linkedOwnerUserId,
        projectName: musicContext.musicName || project.name,
        artisticMetadata,
        bookendArtistName: resolvedArtistStageName || musicContext.artistName || project.channelName || null,
        artistId: project.channelId || project.channelName || 'default_artist',
        artistName: resolvedArtistStageName || musicContext.artistName || project.channelName || 'Atlas Studio',
        genreOrStyle: musicContext.genreOrStyle || '',
        audiovisualSelection: musicContext.audiovisualSelection,
        onAudiovisualFormatResolved: (format) => { activeAudiovisualFormat = format },
        estimatedBpm: musicContext.estimatedBpm ?? null,
        lyricsSummary,
        fullLyrics,
        visualBibleDetails,
        conceptSummary: musicContext.conceptSummary ?? undefined,
        visualPalette: musicContext.visualPalette ?? undefined,
        audioMasterPath: audioAsset?.sourcePath ?? null,
        captions,
        availableAlternativeTakes,
        approvedReferenceImages,
        approvedReferenceEntries,
        projectReferences,
        selectedFlowVideoModel,
        selectedFlowImageModel,
        boundRemoteFlowProjectId,
        stageMapSummary,
        artistRules,
        personalStockLibraries: persistedPersonalLibraries,
        workRootDir: persistentWorkRootDir,
        timeline: baseTimeline,
        assets,
        provider: providerUsed,
        autonomyMode,
        // Open Editing Engine: modo do turno (consult nunca muta a timeline — ver shouldPersist
        // e consultationTurn da sessão MCP acima).
        conversationMode,
        // Conversational Engine: pedido atual + histórico persistente do projeto (contexto contínuo
        // entre turnos e entre provedores). O bloco de conversa é injetado junto ao pedido do usuário.
        userInstruction: [request.instruction ?? '', conversationContextBlock].filter((s) => s.trim()).join('\n'),
        permissions: mergedPermissions,
        mcpSessionMeta: mcpSession
          ? {
              attached: mcpSession.attached,
              serverName: mcpSession.serverName,
              exposedTools: mcpSession.exposedTools,
              getTelemetry: () => mcpSession.buildTelemetry(),
            }
          : null,
        invokeAiProvider,
        // P12-G6-02 / T43: quando MCP real está anexado para Claude/Codex, ativa Agent Workspace (sem Montage Lab override nem Code Lab FFmpeg legado)
        agenticWorkspaceMode: providerUsed !== 'manual' && Boolean(mcpSession?.attached),
        // ATLAS-QA-018: quando o usuário seleciona Claude/Codex/Antigravity, erro real jamais cai silenciosamente em local
        failClosedOnAiProviderError: providerUsed !== 'manual',
        // ATLAS-QA-019: preserva eventuais mutações aplicadas via MCP no SQLite durante o turno da IA
        getLatestTimeline: () => editorRepository.getProject(project.id)?.timeline ?? null,
        editorBaseRevision: project.timelineVersion ?? null,
        getLatestTimelineRevision: () => editorRepository.getProject(project.id)?.timelineVersion ?? null,
      })

      if (request.signal?.aborted) throw new Error('Sessão de edição interrompida antes da aplicação final.')

      // Open Editing Engine: em modo `consult` a gravação é PROIBIDA pelo backend,
      // independentemente do `applyImmediately`/autonomia — consulta jamais muta a timeline.
      const shouldPersist =
        conversationMode !== 'consult' &&
        (request.applyImmediately === true ||
          autonomyMode === 'autonomous_direction' ||
          autonomyMode === 'full_creative_director')

      const initialRevision = session.editorBaseRevision
      if (shouldPersist && initialRevision != null &&
          editorRepository.getProject(project.id)?.timelineVersion !== initialRevision) {
        throw new Error('TIMELINE_VERSION_CONFLICT: a timeline foi revisada durante a edição. Reabra a revisão atual antes de aplicar.')
      }

      // ATLAS-QA-019: em modo assistido (preview sem aplicar), não cria assets órfãos no SQLite antes da confirmação do usuário
      const assetIdRemap = new Map<string, string>()
      if (shouldPersist) {
        for (const added of session.addedEditorAssets) {
          try {
            const existing = editorRepository.findAssetBySource(project.id, added.sourcePath)
            const saved =
              existing ??
              editorRepository.createAsset({
                projectId: project.id,
                kind: added.kind,
                origin: 'file',
                name: added.name,
                sourcePath: added.sourcePath,
                duration: added.duration,
                width: added.width,
                height: added.height,
                fps: added.fps,
                hasAudio: false,
              })
            assetIdRemap.set(added.assetId, saved.id)
            try {
              enqueueAssetProcessing(saved.id)
            } catch {
              /* ignora em testes unitários sem pipeline de mídia */
            }
          } catch {
            /* mantém referência original se repositório estiver mockado em testes */
          }
        }
      }

      const remappedClipsCount = session.finalTimeline.clips.filter((c) => assetIdRemap.has(c.assetId)).length
      const persistedTimeline =
        remappedClipsCount > 0
          ? {
              ...session.finalTimeline,
              clips: session.finalTimeline.clips.map((c) => {
                if (!assetIdRemap.has(c.assetId)) return c
                const remapped: EditorClip = { ...c, assetId: assetIdRemap.get(c.assetId)! }
                if (remapped.aiSlot && !remapped.locked) {
                  remapped.aiSlot = {
                    ...remapped.aiSlot,
                    aiBaselineFingerprint: computeAiClipFingerprint(remapped),
                  }
                }
                return remapped
              }),
            }
          : session.finalTimeline

      let finalSession: CreativeDirectorSessionSnapshot = {
        ...session,
        finalTimeline: persistedTimeline,
      }

      let appliedToProject = false
      if (shouldPersist && (finalSession.timelineChanged !== false || remappedClipsCount > 0)) {
        if (
          finalSession.agenticTimelineAuthored &&
          !finalSession.timelineMutatedInMemory &&
          remappedClipsCount === 0
        ) {
          // A timeline já foi gravada atomicamente via `timeline_apply_patch` / `timeline_rollback` no SQLite sem mutações adicionais em memória.
          // Mídias importadas pelo Atlas e ainda fora do corte não justificam gravar uma nova revisão não revisada.
          appliedToProject = true
        } else {
          editorRepository.updateProject(project.id, {
            timeline: persistedTimeline,
            ...(initialRevision != null ? { expectedVersion: initialRevision } : {}),
          })
          appliedToProject = true
          if (finalSession.temporalReview) {
            // A revisão temporal descreve a revisão auditada; a gravação acima criou outra revisão que ninguém assistiu.
            finalSession = {
              ...finalSession,
              finalPreviewReviewed: false,
              qcScorecard: { ...finalSession.qcScorecard, approved: false, realInspectionPerformed: false },
              ...(finalSession.cinematicBookendReview
                ? { cinematicBookendReview: { ...finalSession.cinematicBookendReview, reviewed: false } }
                : {}),
              temporalReview: markDirectorTemporalReviewStale(
                finalSession.temporalReview,
                'A timeline gravada difere da revisão auditada pelo diretor; é preciso uma nova revisão temporal.',
              ),
              operationalStage:
                finalSession.operationalStage === 'completed' ? 'completed_with_warnings' : finalSession.operationalStage,
            }
          }
        }
        const changedEvent: EditorProjectChangedEvent = {
          projectId: project.id,
          reason: 'progressive-sync',
          sceneNumber: 0,
          message:
            finalSession.authorialDirectionNote ||
            `Atlas AI Director (${EDITING_DIRECTOR_PROVIDER_LABELS[providerUsed]}) atualizou a timeline.`,
        }
        request.onProjectChanged?.(changedEvent)
        this.onProjectChangedCallback?.(changedEvent)
      }

      logger.info('editor.open_creative_director.completed', {
        projectId: project.id,
        provider: providerUsed,
        winnerVariant: finalSession.montageExperiment.winnerVariantId,
        qcApproved: finalSession.qcScorecard.approved,
        qcScore: finalSession.qcScorecard.overallScore,
        appliedToProject,
      })

      // Conversational Engine: registra a resposta do assistente no histórico persistente do projeto.
      const assistantSummary =
        finalSession.authorialDirectionNote ||
        finalSession.brief?.visualLanguage ||
        'Direção aplicada pelo Atlas AI Director.'
      this.recordAssistantMessage({
        projectId: project.id,
        turnId: request.turnId ?? null,
        text: assistantSummary,
        provider: providerUsed,
        mode: conversationMode,
        executionSummary: appliedToProject ? 'Timeline atualizada.' : 'Preview gerado (não aplicado).',
        externalConversationId: finalSession.externalSessionId ?? null,
      })

      return {
        ok: true,
        silentSwitchBlocked: false,
        session: finalSession,
        appliedToProject,
        error: null,
      }
    } catch (error) {
      // Conversational Engine: erro real do turno registrado no histórico (nunca mascarado).
      try {
        const cancelledByUser = request.signal?.aborted === true
        this.recordAssistantMessage({
          projectId: project.id,
          turnId: request.turnId ?? null,
          text: cancelledByUser ? 'Execução interrompida a pedido.' : '',
          provider: providerUsed,
          mode: conversationMode,
          cancelled: cancelledByUser,
          error: cancelledByUser
            ? null
            : sanitizeClaudeDiagnosticText(error instanceof Error ? error.message : String(error), 300),
        })
      } catch {
        /* banco indisponível em testes: melhor esforço */
      }
      return {
        ok: false,
        silentSwitchBlocked: false,
        session: null,
        appliedToProject: false,
        error: sanitizeClaudeDiagnosticText(error instanceof Error ? error.message : String(error), 300),
      }
    } finally {
      mcpSession?.cleanup()
    }
  }
}
