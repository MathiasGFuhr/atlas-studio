import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  EDITING_DIRECTOR_PROVIDER_LABELS,
  normalizeEditingDirectorAutonomyMode,
  normalizeEditingDirectorProvider,
  resolveEditingDirectorSelection,
  sanitizeClaudeDiagnosticText,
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
import type { EditorClip, EditorProject } from '../../../shared/editor/types'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { settingsRepository } from '../../repositories/settingsRepository'
import { editorRoot, enqueueAssetProcessing } from './editorMedia'
import { createScopedEditorMcpSession } from './editorMcpSession'
import {
  defaultEditorConversationStore,
  EditorConversationStore,
} from './EditorConversationStore'
import { dispatchChatVisualRequest, type ChatFlowDispatchResult } from './ChatFlowVisualGenerator'
import { createCreativeExtensionFromChat, type CreativeExtensionRequest, type CreativeExtensionResult } from './ChatCreativeExtensionGenerator'
import { reviewTimelineFromChat, type ChatReviewResult } from './ChatReviewEngine'
import { decideChatToolIntent, type ChatToolIntent } from '../../../shared/editor/chatIntent'
import {
  buildParametricCompositionHtml,
  inferCreativeExtensionKind,
} from '../../../shared/creativeEngine/parametricComposition'
import { OPEN_CREATIVE_DIRECTOR_RESPONSE_SCHEMA } from '../../../shared/creativeEngine/montageLabAndDirector'
import type { AntigravityService } from '../antigravity/AntigravityService'
import type { ClaudeService } from '../claude/ClaudeService'
import type { CodexService } from '../codex/CodexService'
import {
  resolveEffectiveStageDirector,
} from '../../../shared/aiStudio/productionDirectorConfig'
import { logger } from '../logging/logger'

export interface EditorAiDirectorDeps {
  claudeService?: Pick<ClaudeService, 'getStatus' | 'healthCheck' | 'runAuthorizedPrompt'> | null
  codexService?: (Pick<CodexService, 'getStatus' | 'runChatPrompt'> & {
    healthCheck?: CodexService['healthCheck']
  }) | null
  antigravityService?: (Pick<AntigravityService, 'getStatus' | 'runMediaStructuredPrompt'> & {
    healthCheck?: AntigravityService['healthCheck']
    runAiStudioStructuredStep?: AntigravityService['runAiStudioStructuredStep']
  }) | null
}

/**
 * Coleta dicas de `syncOffsetSec` / `sceneId` da produção AI Studio vinculada (quando houver),
 * sem jamais falhar caso o projeto do Editor seja independente.
 */
export function buildSceneHintsForEditorProject(project: EditorProject): Map<string, SceneUpgradeHint> {
  const hints = new Map<string, SceneUpgradeHint>()
  try {
    const runs = aiStudioRepository.listAllRuns()
    const run =
      (project.aiStudioRunId ? runs.find((r) => r.id === project.aiStudioRunId) : null) ??
      runs.find((r) => r.editorProjectId === project.id) ??
      (project.musicProjectId ? runs.find((r) => r.projectId === project.musicProjectId) : null)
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
    artistName: project.channelName ?? null,
    sceneByKey: {},
  }
  try {
    const runs = typeof aiStudioRepository.listAllRuns === 'function' ? aiStudioRepository.listAllRuns() : []
    const run =
      runs.find((r) => r.editorProjectId === project.id) ??
      (project.musicProjectId ? runs.find((r) => r.projectId === project.musicProjectId) : null)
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
    const runs = typeof aiStudioRepository.listAllRuns === 'function' ? aiStudioRepository.listAllRuns() : []
    const explicit = project.aiStudioRunId?.trim()
    const run =
      (explicit ? runs.find((r) => r.id === explicit) : null) ??
      runs.find((r) => r.editorProjectId === project.id) ??
      (project.musicProjectId ? runs.find((r) => r.projectId === project.musicProjectId) : null)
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

/** Resultado do envio unificado do chat (Consolidação Final 8A): exatamente um ramo preenchido. */
export interface ChatSendResult {
  intent: ChatToolIntent
  director?: { ok: boolean; error: string | null; appliedToProject: boolean }
  review?: ChatReviewResult
  creative?: CreativeExtensionResult
  flow?: ChatFlowDispatchResult
}

export class EditorAiDirectorService {
  private readonly deps: EditorAiDirectorDeps
  private readonly supervisor: AgenticEditorSessionSupervisor
  private readonly conversationStore: EditorConversationStore
  private onProjectChangedCallback?: (event: EditorProjectChangedEvent) => void

  constructor(deps: EditorAiDirectorDeps, conversationStore?: EditorConversationStore) {
    this.deps = deps
    this.conversationStore = conversationStore ?? defaultEditorConversationStore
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
  }): EditorConversation {
    const mode = input.mode ?? suggestConversationMode(input.text)
    return this.conversationStore.appendMessage(input.projectId, newConversationMessage({ role: 'user', text: input.text, mode }))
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
    error?: string | null
    externalConversationId?: string | null
  }): EditorConversation {
    if (input.externalConversationId) {
      const conversation = this.conversationStore.getConversation(input.projectId)
      conversation.lastExternalConversationId = input.externalConversationId
      conversation.lastProvider = input.provider ?? conversation.lastProvider
      this.conversationStore.saveConversation(conversation)
    }
    return this.conversationStore.appendMessage(input.projectId, newConversationMessage({
      role: 'assistant',
      text: input.text,
      provider: input.provider,
      mode: input.mode,
      executionSummary: input.executionSummary,
      error: input.error,
    }))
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
  }): Promise<ChatFlowDispatchResult> {
    const projectId = String(request.projectId ?? '').trim()
    const result = await dispatchChatVisualRequest({
      projectId,
      userText: request.userText,
      liveDispatch: request.liveDispatch === true,
    })
    if (projectId) {
      this.recordUserMessage({ projectId, text: request.userText, mode: 'execute' })
      this.recordAssistantMessage({
        projectId,
        text: result.ok
          ? `Criação visual solicitada ao Flow: ${result.plannedCount} cena(s) planejada(s)${result.planOnly ? ' (planejamento; sem consumo de crédito nesta etapa)' : ''}. Sessão: ${result.sessionId ?? '—'}. Referências aprovadas resolvidas: ${result.references.length}.`
          : '',
        provider: 'atlas_chat_flow',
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
  }): Promise<CreativeExtensionResult> {
    const result = await createCreativeExtensionFromChat({
      editorProjectId: input.editorProjectId,
      request: input.request,
    })
    const projectId = String(input.editorProjectId ?? '').trim()
    if (projectId) {
      this.recordUserMessage({
        projectId,
        text: `[Criação criativa] ${input.request.kind}: ${input.request.title || 'sem título'}`,
        mode: 'execute',
      })
      this.recordAssistantMessage({
        projectId,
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
  }): Promise<ChatReviewResult> {
    const result = await reviewTimelineFromChat(input)
    const projectId = String(input.projectId ?? '').trim()
    if (projectId) {
      this.recordUserMessage({ projectId, text: input.userText, mode: 'execute' })
      this.recordAssistantMessage({
        projectId,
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
   * Unificação das ferramentas do chat (Consolidação Final 8A): um único envio roteia
   * contextualmente para a ferramenta correta — direção criativa (fluxo principal),
   * recurso original (sandbox), cenas no Flow (expansão) ou revisão da edição.
   * A intenção é decidida no backend (heurística validável + argumentos validados
   * pelos geradores) e registrada no histórico da conversa.
   */
  async sendChatMessage(request: {
    projectId: string
    userText: string
    applyCorrections?: boolean
    model?: string | null
  }): Promise<ChatSendResult> {
    const projectId = String(request.projectId ?? '').trim()
    const intent = decideChatToolIntent(request.userText)

    if (intent === 'timeline_review') {
      const review = await this.reviewTimelineFromChat({
        projectId,
        userText: request.userText,
        applyCorrections: request.applyCorrections === true,
      })
      return { intent, review }
    }
    if (intent === 'creative_resource') {
      const kind = inferCreativeExtensionKind(request.userText)
      const creative = await this.createCreativeExtension({
        editorProjectId: projectId,
        request: {
          kind,
          title: request.userText.slice(0, 120),
          htmlSource: buildParametricCompositionHtml(request.userText, kind),
          parameters: { origem: 'chat_unificado', pedido: request.userText.slice(0, 400) },
          saveAsReusableRecipe: true,
          placeOnTimeline: null,
        },
      })
      return { intent, creative }
    }
    if (intent === 'flow_visual') {
      const flow = await this.generateVisualsFromChat({ projectId, userText: request.userText })
      return { intent, flow }
    }

    // `direction`: fluxo principal do AI Director (Open Editing Engine + Conversational Engine).
    // O provedor efetivo é resolvido dentro de runOpenCreativeDirector (readiness real; nunca
    // troca silenciosa de IA).
    const director = await this.runOpenCreativeDirector({
      projectId,
      provider: 'claude',
      autonomyMode: 'autonomous_direction',
      instruction: request.userText,
      model: request.model ?? null,
      applyImmediately: true,
    })
    return {
      intent,
      director: { ok: director.ok, error: director.error, appliedToProject: director.appliedToProject },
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
      const runs = typeof aiStudioRepository.listAllRuns === 'function' ? aiStudioRepository.listAllRuns() : []
      const linkedRun =
        runs.find((r) => r.editorProjectId === project.id) ??
        (project.musicProjectId ? runs.find((r) => r.projectId === project.musicProjectId) : null)
      const persisted = linkedRun?.productionConfig?.creativeFreedom
      if (persisted) {
        return {
          ...DEFAULT_PRODUCTION_CREATIVE_FREEDOM,
          ...persisted,
          allowFlowNewImages: persisted.allowFlowNewImages ?? persisted.allowFlowComplementaryScenes,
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
          allowFlowNewImages:
            parsed.allowFlowNewImages ?? parsed.allowFlowComplementaryScenes ?? DEFAULT_PRODUCTION_CREATIVE_FREEDOM.allowFlowNewImages,
        }
      }
    } catch {
      /* ignore */
    }

    return { ...DEFAULT_PRODUCTION_CREATIVE_FREEDOM }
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
      const runs = typeof aiStudioRepository.listAllRuns === 'function' ? aiStudioRepository.listAllRuns() : []
      const linkedRun =
        runs.find((r) => r.editorProjectId === project.id) ??
        (project.musicProjectId ? runs.find((r) => r.projectId === project.musicProjectId) : null)
      if (linkedRun && typeof aiStudioRepository.updateRunStatus === 'function') {
        aiStudioRepository.updateRunStatus(linkedRun.id, {
          productionConfig: {
            ...(linkedRun.productionConfig ?? {}),
            creativeFreedom: merged,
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
    this.recordUserMessage({ projectId: project.id, text: request.instruction ?? '', mode: conversationMode })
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
            editorDirectionContext: { editorProjectId: project.id, getAudiovisualFormat: () => activeAudiovisualFormat },
          })

    const effectiveTimeoutMs = Math.max(30_000, request.timeoutMs ?? 60 * 60 * 1000)
    const invokeAiProvider =
      providerUsed === 'manual'
        ? undefined
        : async (prompt: string) => {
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
                          : latest.toolName === 'execute_creative_code' || latest.toolName === 'render_blender_scene'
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
                  ...(linkedRunDirectorEffort ? { effort: linkedRunDirectorEffort } : {}),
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
                                t.toolName === 'expansion_plan_cinematic_brolls' ||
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
        this.recordAssistantMessage({
          projectId: project.id,
          text: '',
          provider: providerUsed,
          mode: conversationMode,
          error: sanitizeClaudeDiagnosticText(error instanceof Error ? error.message : String(error), 300),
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
