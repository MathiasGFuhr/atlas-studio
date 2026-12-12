import { registerDirectorInstructions } from '../../../shared/creativeEngine/directorInstructionTrace'
/**
 * Supervisor Durável de Sessões do Editor com IA no Processo Principal (Gate G7 & Requisito R09 — T52..T55).
 *
 * Garantias invariantes:
 * - O ciclo de vida da sessão de edição com IA pertence ao processo principal, JAMAIS ao ciclo de vida
 *   de componentes React da interface (sair do Editor, trocar de página ou fechar o painel NUNCA aborta
 *   nem duplica a sessão).
 * - Isolamento estrito por `editorProjectId`: dois ou mais projetos podem ser editados simultaneamente
 *   sem interferência, enquanto uma tentativa duplicada no mesmo projeto ativo é bloqueada com
 *   `EDITOR_SESSION_ALREADY_ACTIVE` (ou reanexada idempotentemente se o mesmo `idempotencyKey` for reenviado).
 * - Persistência atômica imediata de snapshot `'running'` + eventos, heartbeat, ferramentas ativas e revisão
 *   monotônica para reanexação contínua ao retornar ao Editor.
 * - Pausa, retomada e cancelamento explícitos escopados estritamente ao projeto-alvo via `AbortController`.
 * - Checkpoint honesto em `before-quit` e reconciliação de sessões interrompidas no boot sem re-disparo silencioso.
 */

import crypto from 'node:crypto'
import type { EditingDirectorAutonomyMode, EditingDirectorProvider } from '../../../shared/agents/claude'
import type { EditorProjectChangedEvent, EditorTimeline } from '../../../shared/editor/types'
import {
  createEmptyProfessionalQcCriteria,
  normalizeCreativeDirectorSessionSnapshot,
  type CreativeDirectorSessionSnapshot,
  type DirectorSessionEventRecord,
  type DirectorSessionStageId,
  type OpenCreativeEnginePermissions,
  type SupervisedDirectorSessionState,
} from '../../../shared/creativeEngine/sessionContracts'
import {
  CreativeDirectorSessionStore,
  defaultCreativeDirectorSessionStore,
} from '../creativeEngine/CreativeDirectorSessionStore'
import { logger } from '../logging/logger'

export interface SupervisedDirectorStartRequest {
  projectId: string
  projectName?: string
  runId?: string | null
  timeline?: EditorTimeline
  provider: EditingDirectorProvider
  autonomyMode: EditingDirectorAutonomyMode
  instruction?: string
  model?: string | null
  applyImmediately?: boolean
  permissions?: Partial<OpenCreativeEnginePermissions>
  idempotencyKey?: string | null
  timeoutMs?: number
  resumeSessionId?: string | null
}

export interface SupervisedDirectorExecutionHooks {
  sessionId: string
  signal: AbortSignal
  resumeSessionId: string | null
  timeoutMs: number
  reportStage: (stage: DirectorSessionStageId, message: string, activeTools?: string[]) => void
  reportEvent: (
    kind: DirectorSessionEventRecord['kind'],
    message: string,
    extra?: { toolName?: string; stage?: DirectorSessionStageId },
  ) => void
  reportExternalSessionId: (externalSessionId: string) => void
  reportProjectChanged: (event: EditorProjectChangedEvent) => void
}

export interface SupervisedDirectorExecutionOutcome {
  ok: boolean
  silentSwitchBlocked: boolean
  session: CreativeDirectorSessionSnapshot | null
  appliedToProject: boolean
  error: string | null
}

export interface SupervisedDirectorStartResult {
  ok: boolean
  errorCode?: 'EDITOR_SESSION_ALREADY_ACTIVE' | 'INVALID_REQUEST' | 'START_FAILED'
  reattached: boolean
  session: SupervisedDirectorSessionState | null
  error: string | null
}

export interface SupervisedDirectorControlResult {
  ok: boolean
  session: SupervisedDirectorSessionState | null
  error: string | null
}

interface ActiveSupervisedEntry {
  state: SupervisedDirectorSessionState
  abortController: AbortController
  promise: Promise<void>
  request: SupervisedDirectorStartRequest
  heartbeatTimer: ReturnType<typeof setInterval> | null
  pausedRequested: boolean
  cancelledRequested: boolean
  shutdownCheckpointed: boolean
}

const DEFAULT_OPERATIONAL_TIMEOUT_MS = 60 * 60 * 1000 // 60 min teto de segurança configurável (liveness por atividade)
const DEFAULT_HEARTBEAT_INTERVAL_MS = 10_000
const MAX_EVENTS_HISTORY = 120

function cloneSessionState(state: SupervisedDirectorSessionState): SupervisedDirectorSessionState {
  return {
    ...state,
    activeTools: [...state.activeTools],
    events: state.events.map((e) => ({ ...e })),
  }
}

function hydrateStateFromSnapshot(rawSnapshot: CreativeDirectorSessionSnapshot): SupervisedDirectorSessionState {
  const snapshot = normalizeCreativeDirectorSessionSnapshot(rawSnapshot)
  const updatedAt = snapshot.updatedAt ?? snapshot.completedAt ?? snapshot.startedAt
  return {
    sessionId: snapshot.sessionId,
    projectId: snapshot.projectId,
    runId: snapshot.runId ?? null,
    projectName: snapshot.projectName,
    providerUsed: snapshot.providerUsed,
    modelUsed: snapshot.modelUsed,
    autonomyMode: snapshot.autonomyMode,
    status: snapshot.status,
    operationalStage:
      snapshot.operationalStage ??
      (snapshot.status === 'completed'
        ? 'completed'
        : snapshot.status === 'paused'
          ? 'paused_by_user'
          : snapshot.status === 'cancelled'
            ? 'cancelled'
            : snapshot.status === 'failed'
              ? 'failed'
              : 'editing_timeline'),
    revision: typeof snapshot.revision === 'number' && snapshot.revision >= 1 ? snapshot.revision : 1,
    idempotencyKey: null,
    externalSessionId: snapshot.externalSessionId ?? null,
    activeTools: Array.isArray(snapshot.activeTools) ? [...snapshot.activeTools] : [],
    events: Array.isArray(snapshot.events) ? snapshot.events.map((e) => ({ ...e })) : [],
    heartbeatAt: snapshot.heartbeatAt ?? updatedAt,
    startedAt: snapshot.startedAt,
    updatedAt,
    completedAt: snapshot.completedAt,
    pausedByUser: Boolean(snapshot.pausedByUser),
    cancelledByUser: Boolean(snapshot.cancelledByUser),
    interruptedReason: snapshot.interruptedReason ?? null,
    error: snapshot.aiProviderError ?? null,
    appliedToProject: snapshot.status === 'completed',
    silentSwitchBlocked: false,
    snapshot,
  }
}

function buildRunningStubSnapshot(
  state: SupervisedDirectorSessionState,
  req: SupervisedDirectorStartRequest,
  previousSnapshot: CreativeDirectorSessionSnapshot | null,
  opts: { preserveRunContext?: boolean } = {},
): CreativeDirectorSessionSnapshot {
  const normalizedPrev = previousSnapshot ? normalizeCreativeDirectorSessionSnapshot(previousSnapshot) : null
  if (normalizedPrev && opts.preserveRunContext !== false) {
    return {
      ...normalizedPrev,
      sessionId: state.sessionId,
      projectId: state.projectId,
      runId: state.runId ?? normalizedPrev.runId,
      projectName: state.projectName || normalizedPrev.projectName,
      providerUsed: state.providerUsed,
      modelUsed: state.modelUsed ?? normalizedPrev.modelUsed,
      userPrompt: req.instruction ?? normalizedPrev.userPrompt,
      instructions: req.instruction !== undefined && req.instruction !== normalizedPrev.userPrompt
        ? registerDirectorInstructions(req.instruction)
        : normalizedPrev.instructions ?? registerDirectorInstructions(normalizedPrev.userPrompt ?? ''),
      autonomyMode: state.autonomyMode,
      status: state.status,
      operationalStage: state.operationalStage,
      revision: state.revision,
      heartbeatAt: state.heartbeatAt,
      externalSessionId: state.externalSessionId ?? normalizedPrev.externalSessionId ?? null,
      activeTools: [...state.activeTools],
      events: state.events.map((e) => ({ ...e })),
      pausedByUser: Boolean(state.pausedByUser),
      cancelledByUser: Boolean(state.cancelledByUser),
      interruptedReason: state.interruptedReason ?? null,
      aiProviderError: state.error ?? null,
      startedAt: state.startedAt,
      updatedAt: state.updatedAt,
      completedAt: state.completedAt,
    }
  }

  return {
    sessionId: state.sessionId,
    projectId: state.projectId,
    runId: state.runId ?? normalizedPrev?.runId ?? null,
    projectName: state.projectName || normalizedPrev?.projectName || state.projectId,
    artistId: normalizedPrev?.artistId || 'default_artist',
    artistName: normalizedPrev?.artistName || 'Atlas Studio',
    providerUsed: state.providerUsed,
    modelUsed: state.modelUsed,
    canonicalModelUsed: null,
    costNote: null,
    userPrompt: req.instruction ?? '',
    instructions: registerDirectorInstructions(req.instruction ?? ''),
    autonomyMode: state.autonomyMode,
    autonomousModeCleanUi: state.autonomyMode !== 'assisted',
    status: state.status,
    operationalStage: state.operationalStage,
    revision: state.revision,
    heartbeatAt: state.heartbeatAt,
    externalSessionId: state.externalSessionId ?? null,
    activeTools: [...state.activeTools],
    events: state.events.map((e) => ({ ...e })),
    pausedByUser: Boolean(state.pausedByUser),
    cancelledByUser: Boolean(state.cancelledByUser),
    interruptedReason: state.interruptedReason ?? null,
    aiProviderError: state.error ?? null,
    startedAt: state.startedAt,
    updatedAt: state.updatedAt,
    completedAt: state.completedAt,
    brief: {
      briefId: `running_${state.sessionId}`,
      musicName: state.projectName || normalizedPrev?.projectName || state.projectId,
      artistName: normalizedPrev?.artistName || 'Atlas Studio',
      visualLanguage: 'Sessão de direção em andamento no processo principal.',
      emotionalIntent: '',
      narrativeStrategy: '',
      editingRhythm: {
        cadenceDescription: '',
        targetShotDurationSec: { min: 2, max: 5 },
        restraintPreferred: false,
        avoidMechanicalBeatCutting: true,
      },
      photographicTreatment: {
        lookDescription: '',
        baseColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 },
        climaxColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 },
        bridgeColorGrade: { exposure: 0, contrast: 1, saturation: 1, temperature: 5600 },
      },
      cutBehavior: '',
      continuityStrategy: '',
      graphicElements: {
        approach: '',
        useCustomCodeLab: false,
        useHyperFramesAlpha: false,
        typographyMood: 'editorial_minimal',
        avoidTemplateIds: [],
      },
      openingStrategy: { kind: 'atmospheric_landscape_slow_burn', description: '' },
      climaxConstruction: { kind: 'parallel_narrative_convergence', description: '' },
      endingStrategy: { kind: 'lingering_visual_silence_fade', description: '' },
      stockMediaNeeds: [],
      flowExpansionOpportunities: [],
      researchPrinciplesApplied: [],
      memoryDifferentiationNotes: [],
    },
    toolkitSnapshot:
      normalizedPrev?.toolkitSnapshot && normalizedPrev.toolkitSnapshot.tools.length > 0
        ? normalizedPrev.toolkitSnapshot
        : {
            generatedAt: state.startedAt,
            tools: [],
            mcps: [],
            libraries: [],
            renderEngines: [],
            externalServices: [],
            supportedFormats: {
              videoIn: [],
              videoOut: [],
              alphaOverlay: [],
              audioIn: [],
              imageIn: [],
              timelineInterchange: [],
            },
            visualAnalysis: [],
            musicAnalysis: [],
            composition: [],
            mediaGeneration: [],
            customAdaptersCount: 0,
          },
    musicalMap: {
      durationSec: 0,
      estimatedBpm: null,
      overallEnergyProfile: 'narrative_dynamic',
      beatCount: 0,
      downbeatTimesSec: [],
      breathPauseTimesSec: [],
      sections: [],
      dynamicEvents: [],
      antiMechanicalBeatCutPolicy: '',
    },
    mediaPackage: {
      provider: state.providerUsed,
      supportsDirectVideoInput: false,
      supportsImageFramesInput: state.providerUsed !== 'manual',
      aiWatchedRawVideoDirectly: false,
      deliveryMode: 'metadata_only_uninspected',
      epistemicDisclosure: 'Sessão do Diretor IA em andamento; pacote de mídia em preparação.',
      attachedImagePaths: [],
      structuredClipSummaries: [],
    },
    continuity: {
      analyzedClipsCount: 0,
      realMediaInspectedCount: 0,
      continuityScore: 100,
      issues: [],
      visualRepetitionRate: 0,
    },
    memoryDiagnosis: {
      artistId: normalizedPrev?.artistId || 'default_artist',
      analyzedProductionsCount: 0,
      identityAnchorsToPreserve: [],
      repetitionAlerts: [],
      avoidRepeatingEffects: [],
      avoidRepeatingTransitions: [],
      avoidRepeatingTitleTemplates: [],
      avoidRepeatingOpeningPatterns: [],
      avoidRepeatingEndingPatterns: [],
      simplicityPermitted: true,
      summary: '',
    },
    researchReferences: [],
    stockProvenance: [],
    expansionJobs: [],
    customCompositions: [],
    montageExperiment: {
      experimentSection: 'Em edição',
      comparedVariants: [],
      winnerVariantId: 'pending',
      selectionRationale: 'Sessão em andamento no processo principal.',
      createdAt: state.startedAt,
    },
    refinementCycles: [],
    qcScorecard: {
      approved: false,
      realInspectionPerformed: false,
      overallScore: 0,
      criteria: createEmptyProfessionalQcCriteria(),
      defects: [],
      summary: 'Revisão final pendente.',
    },
    creativeDecisions: [],
    improvementsApplied: [],
    selfHealingEvents: [],
    openDirectorPrompt: req.instruction ?? '',
    finalTimeline:
      req.timeline ??
      normalizedPrev?.finalTimeline ?? {
        aspect: '16:9',
        fps: 24,
        tracks: [],
        clips: [],
        watermarks: [],
      },
    addedEditorAssets: [],
  }
}

export class AgenticEditorSessionSupervisor {
  private readonly activeByProject = new Map<string, ActiveSupervisedEntry>()
  private readonly latestByProject = new Map<string, SupervisedDirectorSessionState>()
  private readonly lastRequestByProject = new Map<string, SupervisedDirectorStartRequest>()
  private readonly store: CreativeDirectorSessionStore
  private readonly heartbeatIntervalMs: number
  private readonly defaultTimeoutMs: number
  private reconciledOnBoot = false
  private onSessionChanged?: (state: SupervisedDirectorSessionState) => void
  private onProjectChanged?: (event: EditorProjectChangedEvent) => void

  constructor(
    private readonly executeDirector: (
      request: SupervisedDirectorStartRequest,
      hooks: SupervisedDirectorExecutionHooks,
    ) => Promise<SupervisedDirectorExecutionOutcome>,
    opts: {
      store?: CreativeDirectorSessionStore
      heartbeatIntervalMs?: number
      defaultTimeoutMs?: number
      onSessionChanged?: (state: SupervisedDirectorSessionState) => void
      onProjectChanged?: (event: EditorProjectChangedEvent) => void
    } = {},
  ) {
    this.store = opts.store ?? defaultCreativeDirectorSessionStore
    this.heartbeatIntervalMs = Math.max(250, opts.heartbeatIntervalMs ?? DEFAULT_HEARTBEAT_INTERVAL_MS)
    this.defaultTimeoutMs = Math.max(5_000, opts.defaultTimeoutMs ?? DEFAULT_OPERATIONAL_TIMEOUT_MS)
    this.onSessionChanged = opts.onSessionChanged
    this.onProjectChanged = opts.onProjectChanged
  }

  setListeners(listeners: {
    onSessionChanged?: (state: SupervisedDirectorSessionState) => void
    onProjectChanged?: (event: EditorProjectChangedEvent) => void
  }): void {
    if (listeners.onSessionChanged) this.onSessionChanged = listeners.onSessionChanged
    if (listeners.onProjectChanged) this.onProjectChanged = listeners.onProjectChanged
  }

  /**
   * Reconcilia sessões que ficaram marcadas como `running` no disco após encerramento abrupto/queda,
   * sem jamais disparar gerações ou processos externos automaticamente no boot.
   */
  reconcileInterruptedSessionsOnBoot(): SupervisedDirectorSessionState[] {
    this.reconciledOnBoot = true
    const recovered: SupervisedDirectorSessionState[] = []
    let persistedActive: CreativeDirectorSessionSnapshot[] = []
    try {
      persistedActive = this.store.listSessions({ activeOnly: true })
    } catch {
      return recovered
    }

    const now = new Date().toISOString()
    for (const snap of persistedActive) {
      if (snap.status !== 'running') continue
      if (this.activeByProject.has(snap.projectId)) continue

      const nextRev = (typeof snap.revision === 'number' ? snap.revision : 1) + 1
      const events: DirectorSessionEventRecord[] = [
        ...(Array.isArray(snap.events) ? snap.events : []),
        {
          seq: (snap.events?.length ?? 0) + 1,
          at: now,
          kind: 'warning' as const,
          message:
            'Sessão anterior interrompida antes de concluir; marcada como pausada para retomada explícita sem duplicar trabalho.',
          stage: 'paused_by_user' as const,
        },
      ].slice(-MAX_EVENTS_HISTORY)

      const updatedSnap: CreativeDirectorSessionSnapshot = {
        ...snap,
        status: 'paused',
        operationalStage: 'paused_by_user',
        pausedByUser: true,
        interruptedReason: snap.interruptedReason || 'recovered_after_unexpected_exit',
        revision: nextRev,
        heartbeatAt: now,
        activeTools: [],
        events,
        updatedAt: now,
      }
      try {
        this.store.saveSession(updatedSnap)
      } catch {
        /* ignora erro pontual de disco */
      }
      const hydrated = hydrateStateFromSnapshot(updatedSnap)
      this.latestByProject.set(snap.projectId, hydrated)
      recovered.push(cloneSessionState(hydrated))
    }
    return recovered
  }

  private ensureReconciledOnBoot(): void {
    if (!this.reconciledOnBoot) {
      this.reconcileInterruptedSessionsOnBoot()
    }
  }

  private emitState(state: SupervisedDirectorSessionState): void {
    this.latestByProject.set(state.projectId, cloneSessionState(state))
    try {
      this.onSessionChanged?.(cloneSessionState(state))
    } catch {
      /* listener da UI não pode derrubar o supervisor no main process */
    }
  }

  private persistState(
    state: SupervisedDirectorSessionState,
    req: SupervisedDirectorStartRequest,
    baseSnapshot: CreativeDirectorSessionSnapshot | null,
    opts: { preserveRunContext?: boolean } = {},
  ): void {
    try {
      const snap = buildRunningStubSnapshot(state, req, baseSnapshot, opts)
      this.store.saveSession(snap)
      state.snapshot = snap
    } catch (err) {
      logger.warn('editor.director_supervisor.persist_failed', {
        projectId: state.projectId,
        sessionId: state.sessionId,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  private appendEvent(
    entry: ActiveSupervisedEntry,
    kind: DirectorSessionEventRecord['kind'],
    message: string,
    extra?: { toolName?: string; stage?: DirectorSessionStageId; activeTools?: string[] },
  ): void {
    const now = new Date().toISOString()
    entry.state.revision += 1
    entry.state.updatedAt = now
    entry.state.heartbeatAt = now
    if (extra?.stage) entry.state.operationalStage = extra.stage
    if (extra?.activeTools) entry.state.activeTools = [...extra.activeTools]
    const nextSeq = (entry.state.events[entry.state.events.length - 1]?.seq ?? 0) + 1
    entry.state.events = [
      ...entry.state.events,
      {
        seq: nextSeq,
        at: now,
        kind,
        message,
        ...(extra?.toolName ? { toolName: extra.toolName } : {}),
        ...(extra?.stage ? { stage: extra.stage } : {}),
      },
    ].slice(-MAX_EVENTS_HISTORY)
    this.persistState(entry.state, entry.request, entry.state.snapshot)
    this.emitState(entry.state)
  }

  /**
   * Inicia uma sessão supervisionada em segundo plano no processo principal.
   * Retorna imediatamente com o estado inicial `running`, permitindo navegar livremente pela UI.
   */
  startSession(request: SupervisedDirectorStartRequest): SupervisedDirectorStartResult {
    this.ensureReconciledOnBoot()
    const projectId = String(request.projectId ?? '').trim()
    if (!projectId) {
      return {
        ok: false,
        errorCode: 'INVALID_REQUEST',
        reattached: false,
        session: null,
        error: 'projectId é obrigatório para iniciar a sessão supervisionada do Editor IA.',
      }
    }

    const existingActive = this.activeByProject.get(projectId)
    if (existingActive && existingActive.state.status === 'running') {
      const reqKey = request.idempotencyKey?.trim() || null
      if (reqKey && existingActive.state.idempotencyKey === reqKey) {
        return {
          ok: true,
          reattached: true,
          session: cloneSessionState(existingActive.state),
          error: null,
        }
      }
      return {
        ok: false,
        errorCode: 'EDITOR_SESSION_ALREADY_ACTIVE',
        reattached: false,
        session: cloneSessionState(existingActive.state),
        error:
          'Já existe uma sessão ativa do Diretor IA editando este projeto. Acompanhe o progresso atual, pause ou cancele antes de iniciar outra.',
      }
    }

    const now = new Date().toISOString()
    const previousPersisted = this.store.getLatestSessionForProject(projectId)
    const sessionId = `eddir_${projectId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 12)}_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`
    const initialState: SupervisedDirectorSessionState = {
      sessionId,
      projectId,
      runId: request.runId ?? previousPersisted?.runId ?? null,
      projectName: request.projectName?.trim() || previousPersisted?.projectName || projectId,
      providerUsed: request.provider,
      modelUsed: request.model?.trim() || null,
      autonomyMode: request.autonomyMode,
      status: 'running',
      operationalStage: 'analyzing_music_and_media',
      revision: 1,
      idempotencyKey: request.idempotencyKey?.trim() || null,
      externalSessionId: request.resumeSessionId?.trim() || null,
      activeTools: [],
      events: [
        {
          seq: 1,
          at: now,
          kind: 'lifecycle',
          message: `Sessão supervisionada iniciada (${request.provider}) no processo principal.`,
          stage: 'analyzing_music_and_media',
        },
      ],
      heartbeatAt: now,
      startedAt: now,
      updatedAt: now,
      completedAt: null,
      pausedByUser: false,
      cancelledByUser: false,
      interruptedReason: null,
      error: null,
      appliedToProject: false,
      silentSwitchBlocked: false,
      snapshot: null,
    }

    const abortController = new AbortController()
    const normalizedRequest: SupervisedDirectorStartRequest = {
      ...request,
      projectId,
      timeoutMs: request.timeoutMs ?? this.defaultTimeoutMs,
    }
    this.lastRequestByProject.set(projectId, normalizedRequest)

    const entry: ActiveSupervisedEntry = {
      state: initialState,
      abortController,
      promise: Promise.resolve(),
      request: normalizedRequest,
      heartbeatTimer: null,
      pausedRequested: false,
      cancelledRequested: false,
      shutdownCheckpointed: false,
    }

    const isSameSessionResume = Boolean(
      request.resumeSessionId?.trim() &&
        previousPersisted &&
        previousPersisted.providerUsed === request.provider,
    )
    this.persistState(entry.state, normalizedRequest, previousPersisted, {
      preserveRunContext: isSameSessionResume,
    })
    this.activeByProject.set(projectId, entry)
    this.emitState(entry.state)

    entry.heartbeatTimer = setInterval(() => {
      if (entry.state.status !== 'running') return
      entry.state.heartbeatAt = new Date().toISOString()
      entry.state.updatedAt = entry.state.heartbeatAt
      this.emitState(entry.state)
    }, this.heartbeatIntervalMs)
    entry.heartbeatTimer.unref?.()

    const hooks: SupervisedDirectorExecutionHooks = {
      sessionId,
      signal: abortController.signal,
      resumeSessionId: normalizedRequest.resumeSessionId ?? null,
      timeoutMs: normalizedRequest.timeoutMs ?? this.defaultTimeoutMs,
      reportStage: (stage, message, activeTools) => {
        if (entry.state.status !== 'running') return
        this.appendEvent(entry, 'stage', message, { stage, activeTools })
      },
      reportEvent: (kind, message, extra) => {
        if (entry.state.status !== 'running') return
        this.appendEvent(entry, kind, message, extra)
      },
      reportExternalSessionId: (externalSessionId) => {
        if (!externalSessionId?.trim()) return
        entry.state.externalSessionId = externalSessionId.trim()
        entry.state.revision += 1
        entry.state.updatedAt = new Date().toISOString()
        this.persistState(entry.state, entry.request, entry.state.snapshot)
        this.emitState(entry.state)
      },
      reportProjectChanged: (event) => {
        try {
          this.onProjectChanged?.(event)
        } catch {
          /* ignore */
        }
      },
    }

    entry.promise = (async () => {
      try {
        const outcome = await this.executeDirector(normalizedRequest, hooks)
        if (entry.shutdownCheckpointed) return

        const finishedAt = new Date().toISOString()
        if (entry.cancelledRequested) {
          entry.state.status = 'cancelled'
          entry.state.operationalStage = 'cancelled'
          entry.state.cancelledByUser = true
          entry.state.completedAt = finishedAt
          entry.state.activeTools = []
          this.appendEvent(entry, 'lifecycle', 'Sessão encerrada após cancelamento pelo usuário.', {
            stage: 'cancelled',
            activeTools: [],
          })
          return
        }
        if (entry.pausedRequested) {
          entry.state.status = 'paused'
          entry.state.operationalStage = 'paused_by_user'
          entry.state.pausedByUser = true
          entry.state.interruptedReason = 'paused_by_user'
          entry.state.activeTools = []
          this.appendEvent(entry, 'lifecycle', 'Sessão pausada preservando contexto e edições já gravadas.', {
            stage: 'paused_by_user',
            activeTools: [],
          })
          return
        }

        if (outcome.ok && outcome.session) {
          const nextRev = entry.state.revision + 1
          const stage = outcome.session.operationalStage ?? 'completed'
          const eventMessage = stage === 'waiting_flow_jobs'
            ? 'Turno de direção encerrado. Há cenas aguardando o Flow.'
            : stage === 'completed_with_warnings'
              ? 'Turno de direção encerrado com pendências de execução ou validação.'
              : outcome.appliedToProject
                ? 'Direção cinematográfica aplicada na timeline.'
                : 'Turno de direção encerrado. Consulte a montagem e suas evidências.'
          const nextEvents: DirectorSessionEventRecord[] = [
            ...entry.state.events,
            {
              seq: (entry.state.events[entry.state.events.length - 1]?.seq ?? 0) + 1,
              at: finishedAt,
              kind: 'lifecycle' as const,
              message: eventMessage,
              stage,
            },
          ].slice(-MAX_EVENTS_HISTORY)

          const enrichedSnap: CreativeDirectorSessionSnapshot = {
            ...outcome.session,
            sessionId: entry.state.sessionId,
            status: 'completed',
            operationalStage: outcome.session.operationalStage ?? 'completed',
            revision: nextRev,
            heartbeatAt: finishedAt,
            activeTools: [],
            events: nextEvents,
            externalSessionId: outcome.session.externalSessionId ?? entry.state.externalSessionId ?? null,
            updatedAt: finishedAt,
            completedAt: outcome.session.completedAt ?? finishedAt,
          }
          try {
            this.store.saveSession(enrichedSnap)
          } catch {
            /* ignore */
          }

          entry.state.status = 'completed'
          entry.state.operationalStage = enrichedSnap.operationalStage ?? 'completed'
          entry.state.revision = nextRev
          entry.state.heartbeatAt = finishedAt
          entry.state.updatedAt = finishedAt
          entry.state.completedAt = finishedAt
          entry.state.modelUsed = enrichedSnap.modelUsed
          entry.state.externalSessionId = enrichedSnap.externalSessionId ?? null
          entry.state.activeTools = []
          entry.state.events = nextEvents
          entry.state.appliedToProject = outcome.appliedToProject
          entry.state.silentSwitchBlocked = outcome.silentSwitchBlocked
          entry.state.error = null
          entry.state.snapshot = enrichedSnap
          this.emitState(entry.state)
          return
        }

        entry.state.status = 'failed'
        entry.state.operationalStage = 'failed'
        entry.state.completedAt = finishedAt
        entry.state.error = outcome.error || 'Falha ao executar o Diretor de Edição.'
        entry.state.silentSwitchBlocked = outcome.silentSwitchBlocked
        entry.state.activeTools = []
        this.appendEvent(entry, 'error', entry.state.error, { stage: 'failed', activeTools: [] })
      } catch (err) {
        if (entry.shutdownCheckpointed) return
        const finishedAt = new Date().toISOString()
        if (entry.cancelledRequested) {
          entry.state.status = 'cancelled'
          entry.state.operationalStage = 'cancelled'
          entry.state.cancelledByUser = true
          entry.state.completedAt = finishedAt
          entry.state.activeTools = []
          this.appendEvent(entry, 'lifecycle', 'Sessão cancelada pelo usuário.', {
            stage: 'cancelled',
            activeTools: [],
          })
          return
        }
        if (entry.pausedRequested) {
          entry.state.status = 'paused'
          entry.state.operationalStage = 'paused_by_user'
          entry.state.pausedByUser = true
          entry.state.interruptedReason = 'paused_by_user'
          entry.state.activeTools = []
          this.appendEvent(entry, 'lifecycle', 'Sessão pausada pelo usuário.', {
            stage: 'paused_by_user',
            activeTools: [],
          })
          return
        }
        const msg = err instanceof Error ? err.message : String(err)
        entry.state.status = 'failed'
        entry.state.operationalStage = 'failed'
        entry.state.completedAt = finishedAt
        entry.state.error = msg
        entry.state.activeTools = []
        this.appendEvent(entry, 'error', msg, { stage: 'failed', activeTools: [] })
      } finally {
        if (entry.heartbeatTimer) {
          clearInterval(entry.heartbeatTimer)
          entry.heartbeatTimer = null
        }
        if (this.activeByProject.get(projectId) === entry) {
          this.activeByProject.delete(projectId)
        }
      }
    })()

    return {
      ok: true,
      reattached: false,
      session: cloneSessionState(entry.state),
      error: null,
    }
  }

  getSession(projectId: string): SupervisedDirectorSessionState | null {
    this.ensureReconciledOnBoot()
    const cleanId = String(projectId ?? '').trim()
    if (!cleanId) return null
    const active = this.activeByProject.get(cleanId)
    if (active) return cloneSessionState(active.state)
    const cached = this.latestByProject.get(cleanId)
    if (cached) return cloneSessionState(cached)
    const persisted = this.store.getLatestSessionForProject(cleanId)
    if (!persisted) return null
    const hydrated = hydrateStateFromSnapshot(persisted)
    this.latestByProject.set(cleanId, hydrated)
    return cloneSessionState(hydrated)
  }

  listSessions(opts: { activeOnly?: boolean } = {}): SupervisedDirectorSessionState[] {
    this.ensureReconciledOnBoot()
    const byProject = new Map<string, SupervisedDirectorSessionState>()

    try {
      for (const snap of this.store.listSessions({ activeOnly: opts.activeOnly })) {
        byProject.set(snap.projectId, hydrateStateFromSnapshot(snap))
      }
    } catch {
      /* ignore */
    }
    for (const [pid, state] of this.latestByProject.entries()) {
      if (opts.activeOnly && (state.status === 'completed' || state.status === 'cancelled' || state.status === 'failed')) {
        continue
      }
      byProject.set(pid, cloneSessionState(state))
    }
    for (const [pid, entry] of this.activeByProject.entries()) {
      byProject.set(pid, cloneSessionState(entry.state))
    }

    return Array.from(byProject.values()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
  }

  pauseSession(projectId: string): SupervisedDirectorControlResult {
    this.ensureReconciledOnBoot()
    const cleanId = String(projectId ?? '').trim()
    const entry = this.activeByProject.get(cleanId)
    if (!entry) {
      const existing = this.getSession(cleanId)
      if (existing && existing.status === 'paused') {
        return { ok: true, session: existing, error: null }
      }
      return {
        ok: false,
        session: existing,
        error: 'Nenhuma sessão ativa em execução para pausar neste projeto.',
      }
    }

    entry.pausedRequested = true
    entry.state.status = 'paused'
    entry.state.operationalStage = 'paused_by_user'
    entry.state.pausedByUser = true
    entry.state.interruptedReason = 'paused_by_user'
    entry.state.activeTools = []
    this.appendEvent(entry, 'lifecycle', 'Pausa solicitada pelo usuário (escopo isolado a este projeto).', {
      stage: 'paused_by_user',
      activeTools: [],
    })
    entry.abortController.abort()
    return { ok: true, session: cloneSessionState(entry.state), error: null }
  }

  cancelSession(projectId: string): SupervisedDirectorControlResult {
    this.ensureReconciledOnBoot()
    const cleanId = String(projectId ?? '').trim()
    const entry = this.activeByProject.get(cleanId)
    if (!entry) {
      const existing = this.getSession(cleanId)
      if (existing && existing.status === 'paused') {
        const now = new Date().toISOString()
        const cancelled: SupervisedDirectorSessionState = {
          ...existing,
          status: 'cancelled',
          operationalStage: 'cancelled',
          cancelledByUser: true,
          completedAt: now,
          updatedAt: now,
          revision: existing.revision + 1,
          activeTools: [],
        }
        if (existing.snapshot) {
          const updatedSnap: CreativeDirectorSessionSnapshot = {
            ...existing.snapshot,
            status: 'cancelled',
            operationalStage: 'cancelled',
            cancelledByUser: true,
            completedAt: now,
            updatedAt: now,
            revision: cancelled.revision,
          }
          try {
            this.store.saveSession(updatedSnap)
          } catch {
            /* ignore */
          }
          cancelled.snapshot = updatedSnap
        }
        this.emitState(cancelled)
        return { ok: true, session: cancelled, error: null }
      }
      return {
        ok: false,
        session: existing,
        error: 'Nenhuma sessão ativa ou pausada para cancelar neste projeto.',
      }
    }

    entry.cancelledRequested = true
    const now = new Date().toISOString()
    entry.state.status = 'cancelled'
    entry.state.operationalStage = 'cancelled'
    entry.state.cancelledByUser = true
    entry.state.completedAt = now
    entry.state.activeTools = []
    this.appendEvent(entry, 'lifecycle', 'Cancelamento solicitado pelo usuário (escopo isolado a este projeto).', {
      stage: 'cancelled',
      activeTools: [],
    })
    entry.abortController.abort()
    return { ok: true, session: cloneSessionState(entry.state), error: null }
  }

  resumeSession(
    projectId: string,
    override?: Partial<SupervisedDirectorStartRequest>,
  ): SupervisedDirectorStartResult {
    this.ensureReconciledOnBoot()
    const cleanId = String(projectId ?? '').trim()
    const current = this.getSession(cleanId)
    if (current && current.status === 'running') {
      return { ok: true, reattached: true, session: current, error: null }
    }

    const savedReq = this.lastRequestByProject.get(cleanId)
    const snap = current?.snapshot ?? null
    if (!savedReq && !snap && !override?.provider) {
      return {
        ok: false,
        errorCode: 'INVALID_REQUEST',
        reattached: false,
        session: current,
        error: 'Nenhuma sessão anterior encontrada para retomar neste projeto.',
      }
    }

    const targetProvider = override?.provider ?? savedReq?.provider ?? snap?.providerUsed ?? 'manual'
    const sameProviderAsSnapshot = !snap || snap.providerUsed === targetProvider
    const sameProviderAsCurrent = !current || current.providerUsed === targetProvider
    const resumeReq: SupervisedDirectorStartRequest = {
      projectId: cleanId,
      projectName: override?.projectName ?? savedReq?.projectName ?? snap?.projectName,
      runId: override?.runId ?? savedReq?.runId ?? snap?.runId ?? null,
      provider: targetProvider,
      autonomyMode: override?.autonomyMode ?? savedReq?.autonomyMode ?? snap?.autonomyMode ?? 'autonomous_direction',
      instruction: override?.instruction ?? savedReq?.instruction ?? snap?.userPrompt ?? '',
      model:
        override?.model !== undefined
          ? override.model
          : (savedReq?.provider === targetProvider ? savedReq?.model : undefined) ??
            (sameProviderAsSnapshot ? snap?.modelUsed : undefined) ??
            null,
      applyImmediately: override?.applyImmediately ?? savedReq?.applyImmediately ?? true,
      permissions: override?.permissions ?? savedReq?.permissions ?? snap?.authorizedPermissions,
      timeoutMs: override?.timeoutMs ?? savedReq?.timeoutMs,
      resumeSessionId:
        override?.resumeSessionId ??
        (sameProviderAsCurrent ? current?.externalSessionId : null) ??
        (sameProviderAsSnapshot ? snap?.externalSessionId : null) ??
        null,
    }
    return this.startSession(resumeReq)
  }

  async waitForProjectSettlement(projectId: string): Promise<SupervisedDirectorSessionState | null> {
    const cleanId = String(projectId ?? '').trim()
    const active = this.activeByProject.get(cleanId)
    if (active) {
      await active.promise.catch(() => undefined)
    }
    return this.getSession(cleanId)
  }

  /**
   * Checkpoint limpo durante `before-quit` (P12-R09-05 / T54):
   * encerra subturnos locais ativos de forma graciosa e persiste `status: 'paused'` com
   * `interruptedReason: 'app_shutdown_checkpointed'` para recuperação honesta sem duplicação no próximo boot.
   */
  checkpointActiveSessionsOnShutdown(): number {
    let count = 0
    const now = new Date().toISOString()
    for (const entry of this.activeByProject.values()) {
      if (entry.state.status !== 'running') continue
      entry.shutdownCheckpointed = true
      entry.state.status = 'paused'
      entry.state.operationalStage = 'paused_by_user'
      entry.state.pausedByUser = true
      entry.state.interruptedReason = 'app_shutdown_checkpointed'
      entry.state.activeTools = []
      entry.state.updatedAt = now
      entry.state.heartbeatAt = now
      entry.state.revision += 1
      entry.state.events = [
        ...entry.state.events,
        {
          seq: (entry.state.events[entry.state.events.length - 1]?.seq ?? 0) + 1,
          at: now,
          kind: 'lifecycle' as const,
          message: 'Checkpoint gravado no encerramento do Atlas Studio; pronto para retomada explícita.',
          stage: 'paused_by_user' as const,
        },
      ].slice(-MAX_EVENTS_HISTORY)
      if (entry.heartbeatTimer) {
        clearInterval(entry.heartbeatTimer)
        entry.heartbeatTimer = null
      }
      this.persistState(entry.state, entry.request, entry.state.snapshot)
      this.emitState(entry.state)
      try {
        entry.abortController.abort()
      } catch {
        /* ignore */
      }
      count += 1
    }
    this.activeByProject.clear()
    return count
  }
}
