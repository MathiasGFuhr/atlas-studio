/**
 * Ponte real entre a Expansão Cinematográfica Autônoma e a infraestrutura global
 * existente do Google Flow no Atlas Studio.
 *
 * Reutilização obrigatória (ZERO infraestrutura paralela):
 * - Governador global: `FlowDispatchGovernor` (`getSharedFlowDispatchGovernor()`).
 * - Fila persistida SQLite: `persistentProductionQueueStore` (`ai_studio_production_queues`).
 * - Vínculo remoto único por produção: `ai_studio_flow_project_bindings` + reconciliação de
 *   `ai_studio_reference_graphs`, `ai_studio_cost_ledger` e `listFlowProjects()`.
 * - Executor real de Flow: `FlowSceneAndBrollService` (`defaultFlowSceneAndBrollService`).
 * - Inspeção real de qualidade: `MediaIntelligenceService` + `probeVideo` (FFmpeg empacotado).
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { FlowProviderCapabilities, FlowProjectMediaInspection } from '../../../shared/flowVideo'
import type {
  CinematicBrollExpansionRequestRecord,
  CinematicExpansionAttemptRecord,
  CinematicExpansionQcResult,
  ExpansionQcCanonicalState,
} from '../../../shared/creativeEngine/cinematicExpansion'
import {
  buildIntelligentReplanPrompt,
  selectOptimalFlowStrategy,
} from '../../../shared/creativeEngine/cinematicExpansion'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import {
  defaultFlowSceneAndBrollService,
  type FlowSceneAndBrollService,
  type GenerateBrollVideoInput,
  type GenerateSceneInitialFrameInput,
} from '../aiStudio/FlowSceneAndBrollService'
import { persistentProductionQueueStore } from '../aiStudio/PersistentProductionQueueStore'
import { withSerializedDbMutation } from '../aiStudio/dbMutationSerializer'
import {
  buildFlowProjectUrl,
  classifyRemoteFlowJobFromProjectInspection,
} from '../aiStudio/remoteFlowReconciliation'
import {
  FlowDispatchAbortedError,
  FlowDispatchGovernor,
  getSharedFlowDispatchGovernor,
  type FlowDispatchLease,
} from '../flow/FlowDispatchGovernor'
import type { FlowErrorCategory } from '../flow/flowErrorTaxonomy'
import type { FlowProviderJobResult } from '../flow/video/FlowProvider'
import { probeVideo } from '../media/ffmpegVideo'
import { MediaIntelligenceService } from './MediaIntelligenceService'
import { logger } from '../logging/logger'

export interface FlowExpansionBindingResolution {
  ok: boolean
  flowProjectId: string | null
  flowProjectTitle: string | null
  flowProjectUrl: string | null
  accountId: string | null
  recoveredFrom:
    | 'flow_project_bindings'
    | 'visual_dependency_graph'
    | 'cost_ledger'
    | 'remote_project_list'
    | 'safe_new_project_allowed'
    | 'conflict_or_missing'
  reason: string
}

export interface FlowExpansionProviderAdapter {
  getCapabilities: (opts?: { forceRefresh?: boolean }) => Promise<FlowProviderCapabilities | null>
  listFlowProjects: (opts?: { requireFresh?: boolean }) => Promise<Array<{ id: string; title: string; url?: string | null }>>
  inspectRemoteFlowProject: (flowProjectId: string) => Promise<FlowProjectMediaInspection | null>
  getRemoteJob: (remoteJobId: string) => Promise<FlowProviderJobResult | null>
  /** Consulta detalhada de status do job remoto diferenciando 404 confirmado de erro/timeout transitório de transporte. */
  pollRemoteJobDetailed?: (remoteJobId: string) => Promise<
    | { ok: true; job: FlowProviderJobResult }
    | { ok: false; notFound: boolean; transient: boolean; errorCode?: string; errorMessage?: string }
  >
  submitImageFrame: (input: {
    request: CinematicBrollExpansionRequestRecord
    ownerUserId: string
    flowProjectId: string | null
    flowNewProjectTitle?: string
    imagePrompt: string
    outputDir: string
    expectedFreeOnly?: boolean
  }) => Promise<{
    ok: boolean
    remoteJobId?: string | null
    remoteFlowProjectId?: string | null
    acceptedAt?: string
    outputImagePath?: string | null
    errorCode?: string
    errorMessage?: string
    retryable?: boolean
    errorCategory?: FlowErrorCategory
    submittedToFlow?: boolean
  }>
  submitBrollVideo: (input: {
    request: CinematicBrollExpansionRequestRecord
    ownerUserId: string
    flowProjectId: string | null
    flowNewProjectTitle?: string
    initialFramePath: string | null
    videoPrompt: string
    outputDir: string
    expectedFreeOnly?: boolean
  }) => Promise<{
    ok: boolean
    remoteJobId?: string | null
    acceptedAt?: string
    remoteFlowProjectId?: string | null
    errorCode?: string
    errorMessage?: string
    retryable?: boolean
    errorCategory?: FlowErrorCategory
    submittedToFlow?: boolean
  }>
  downloadCompletedVideo: (input: {
    request: CinematicBrollExpansionRequestRecord
    remoteJob: FlowProviderJobResult
    remoteMediaId?: string | null
    flowProjectId: string | null
    outputDir: string
  }) => Promise<{
    ok: boolean
    localPath?: string | null
    sha256?: string | null
    remoteMediaId?: string | null
    errorCode?: string
    errorMessage?: string
    retryable?: boolean
  }>
}

export interface FlowExpansionMediaQcEvaluator {
  evaluateMedia: (input: {
    mediaPath: string
    kind: 'image' | 'video'
    request: CinematicBrollExpansionRequestRecord
    technicalMetrics: CinematicExpansionQcResult['technicalChecks']
  }) => Promise<{
    state: ExpansionQcCanonicalState
    artisticChecks?: Partial<CinematicExpansionQcResult['artisticChecks']>
    issues?: string[]
    replanHint?: string | null
    evaluatorErrorMessage?: string | null
  }>
}

interface ExecuteExpansionRequestInput {
  request: CinematicBrollExpansionRequestRecord
  ownerUserId: string
  flowProjectTitle?: string | null
  flowModalityPolicy: 'auto' | 'free_only' | 'allow_paid'
  allowFlowNewImages: boolean
  outputDir: string
  dispatchPriority?: 'manual' | 'batch'
  signal?: { readonly aborted: boolean }
  onUpdate: (next: CinematicBrollExpansionRequestRecord) => void
}

type ExpansionFlowProjectTarget = { flowProjectId: string | null; flowNewProjectTitle?: string }

function sha256File(filePath: string): string {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex')
}

function promptFingerprint(prompt: string): string {
  return crypto.createHash('sha256').update(prompt.trim()).digest('hex').slice(0, 16)
}

function normalizeTitle(t: string): string {
  return t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
}

export function buildExpansionTargetKey(runId: string, kind: 'image' | 'video', expansionId: string): string {
  return `${runId}:exp:${kind === 'image' ? 'img' : 'vid'}:${expansionId}`
}

/**
 * Chave da expansão na fila global do Flow, separada da chave da produção do Clipe com IA.
 * O watchdog repausa a cada varredura toda produção pausada; com a chave da própria produção, a cena
 * pedida no editor ficava presa em silêncio. A expansão tem pausa e cancelamento próprios.
 */
export function buildExpansionQueueRunKey(input: { runId: string | null; productionId: string }): string {
  return `exp:${input.runId?.trim() || input.productionId}`
}

/**
 * Cria o adaptador padrão que reutiliza integralmente `FlowSceneAndBrollService`
 * (preflight, transporte de referências, submissão Veo/Nano Banana, ledger, reconciliação e download).
 */
export function createDefaultFlowExpansionProviderAdapter(
  flowService: FlowSceneAndBrollService = defaultFlowSceneAndBrollService,
): FlowExpansionProviderAdapter {
  const internalService = flowService as unknown as {
    getProvider?: () => {
      listFlowProjects?: FlowExpansionProviderAdapter['listFlowProjects']
      getJob?: (id: string) => Promise<FlowProviderJobResult>
      downloadAsset?: (asset: unknown, dest: string) => Promise<{ filePath: string; mimeType?: string }>
      downloadExistingMedia?: (flowProjectId: string, mediaId: string, dest: string, opts?: unknown) => Promise<{ filePath: string; mimeType?: string }>
    }
  }

  return {
    async getCapabilities(opts) {
      const force = Boolean(opts?.forceRefresh)
      return flowService.getProviderCapabilitiesSnapshot({
        forceRefresh: force,
        probeMode: force ? 'full' : 'quick',
      })
    },

    async listFlowProjects(opts) {
      const prov = internalService.getProvider?.()
      if (!prov?.listFlowProjects) {
        if (opts?.requireFresh) throw new Error('A lista de projetos do Flow está indisponível.')
        return []
      }
      try {
        const list = await prov.listFlowProjects(opts)
        return list.map((p) => ({
          id: p.id,
          title: p.title ?? '',
          url: p.url ?? buildFlowProjectUrl(p.id),
        }))
      } catch (error) {
        if (opts?.requireFresh) throw error
        return []
      }
    },

    async inspectRemoteFlowProject(flowProjectId: string) {
      return flowService.inspectRemoteFlowProject(flowProjectId, { limit: 60 })
    },

    async getRemoteJob(remoteJobId: string) {
      const polled = await flowService.pollRemoteFlowJob(remoteJobId)
      return polled.ok ? polled.job : null
    },

    async pollRemoteJobDetailed(remoteJobId: string) {
      const polled = await flowService.pollRemoteFlowJob(remoteJobId)
      if (polled.ok) {
        return { ok: true as const, job: polled.job }
      }
      return {
        ok: false as const,
        notFound: polled.notFound,
        transient: polled.transient,
        errorCode: polled.errorCode,
        errorMessage: polled.errorMessage,
      }
    },

    async submitImageFrame(input) {
      const reqId = `exp-img-${input.request.expansionId}-${Date.now().toString(36)}`
      const genInput: GenerateSceneInitialFrameInput = {
        requestId: reqId,
        ownerUserId: input.ownerUserId,
        projectId: input.request.productionId,
        runId: input.request.runId ?? input.request.productionId,
        sceneNumber: input.request.sceneNumber,
        sceneId: input.request.sceneId,
        prompt: input.imagePrompt,
        pertinentRefIds: input.request.requiredReferenceIds,
        sceneCategory: 'NARRATIVE_BROLL',
        imageModel: input.request.selectedImageModel ?? undefined,
        aspectRatio: '16:9',
        flowProjectId: input.flowProjectId ?? undefined,
        flowNewProjectTitle: input.flowNewProjectTitle,
        uploadRightsConsented: true,
        autoApproveOnQcPass: true,
        allowBusyRemoteJob: true,
        allowStandaloneWithoutGraph: true,
        expectedFreeOnly: input.expectedFreeOnly === true,
      }
      const env = await flowService.generateSceneInitialFrame(genInput)
      const data = env.data as { providerJobId?: string; flowProjectId?: string; localPath?: string; asset?: { localPath?: string } } | undefined
      if (env.status === 'ok') {
        return {
          ok: true,
          remoteJobId: data?.providerJobId ?? env.jobId ?? reqId,
          remoteFlowProjectId: data?.flowProjectId,
          acceptedAt: new Date().toISOString(),
          outputImagePath: data?.asset?.localPath ?? data?.localPath ?? null,
          submittedToFlow: true,
        }
      }
      const code = env.error?.code ?? 'FLOW_IMAGE_EXPANSION_FAILED'
      const retryable = env.status === 'retryable_error'
      return {
        ok: false,
        remoteJobId: data?.providerJobId,
        remoteFlowProjectId: data?.flowProjectId,
        errorCode: code,
        errorMessage: env.error?.message ?? 'Falha ao gerar frame de expansão no Flow.',
        retryable,
        errorCategory: code === 'FLOW_RATE_LIMITED' ? 'rate_limit' : code === 'FLOW_SESSION_BUSY' ? 'session_busy' : undefined,
        submittedToFlow: Boolean(data?.providerJobId) || code === 'SUBMIT_TRANSPORT_ERROR',
      }
    },

    async submitBrollVideo(input) {
      const reqId = `exp-vid-${input.request.expansionId}-a${input.request.attempts.length + 1}`
      const genInput: GenerateBrollVideoInput = {
        requestId: reqId,
        ownerUserId: input.ownerUserId,
        projectId: input.request.productionId,
        runId: input.request.runId ?? input.request.productionId,
        sceneNumber: input.request.sceneNumber,
        sceneId: input.request.sceneId,
        prompt: input.videoPrompt,
        initialFramePath: input.initialFramePath,
        videoModel: input.request.selectedModel,
        durationSec: input.request.supportedModelDurationSec,
        aspectRatio: '16:9',
        downloadQuality: 'original',
        authorizePaidUpscale: false,
        flowProjectId: input.flowProjectId ?? undefined,
        flowNewProjectTitle: input.flowNewProjectTitle,
        uploadRightsConsented: true,
        requireApprovedFrame: false,
        autoApproveVideoOnComplete: false,
        allowBusyRemoteJob: true,
        expectedFreeOnly: input.expectedFreeOnly === true,
      }
      const submitted = await flowService.submitBrollVideoAsync(genInput)
      if (!submitted.ok) {
        const receipt = submitted.envelope.data as { providerJobId?: string; flowProjectId?: string } | undefined
        if (receipt?.providerJobId) {
          return {
            ok: true,
            remoteJobId: receipt.providerJobId,
            remoteFlowProjectId: receipt.flowProjectId ?? input.flowProjectId,
            submittedToFlow: true,
          }
        }
        const code = submitted.envelope.error?.code ?? 'FLOW_VIDEO_SUBMIT_FAILED'
        const isTransientStartOrBusy =
          code === 'FLOWPILOT_START_FAILED' ||
          code === 'FLOW_SESSION_BUSY' ||
          code === 'FLOW_RATE_LIMITED' ||
          code === 'SUBMIT_VIDEO_TRANSPORT_ERROR'
        return {
          ok: false,
          errorCode: code,
          errorMessage: submitted.envelope.error?.message ?? 'Falha ao enviar vídeo de expansão ao Flow.',
          retryable: submitted.envelope.status === 'retryable_error' || isTransientStartOrBusy,
          errorCategory:
            code === 'FLOW_RATE_LIMITED'
              ? 'rate_limit'
              : code === 'FLOW_SESSION_BUSY'
                ? 'session_busy'
                : code === 'FLOWPILOT_START_FAILED'
                  ? 'connection_failure'
                  : undefined,
          submittedToFlow: code === 'SUBMIT_VIDEO_TRANSPORT_ERROR',
        }
      }
      return {
        ok: true,
        remoteJobId: submitted.context.submittedJobId,
        acceptedAt: submitted.context.submittedAt,
        remoteFlowProjectId: submitted.context.flowProjectId ?? input.flowProjectId,
        submittedToFlow: true,
      }
    },

    async downloadCompletedVideo(input) {
      const prov = internalService.getProvider?.()
      fs.mkdirSync(input.outputDir, { recursive: true })
      const destPath = path.join(
        input.outputDir,
        `${input.request.sceneId}_${input.request.expansionId.slice(-6)}_v${input.request.attempts.length + 1}.mp4`,
      )
      try {
        const firstAsset = input.remoteJob.assets?.[0]
        if (firstAsset && prov?.downloadAsset) {
          const dl = await prov.downloadAsset(firstAsset, destPath)
          if (dl?.filePath && fs.existsSync(dl.filePath) && fs.statSync(dl.filePath).size > 256) {
            return {
              ok: true,
              localPath: dl.filePath,
              sha256: sha256File(dl.filePath),
              remoteMediaId:
                (typeof firstAsset.metadata?.mediaId === 'string' && firstAsset.metadata.mediaId) ||
                firstAsset.id ||
                input.remoteMediaId ||
                null,
            }
          }
        }
        if (input.remoteMediaId && input.flowProjectId && prov?.downloadExistingMedia) {
          const dl = await prov.downloadExistingMedia(input.flowProjectId, input.remoteMediaId, destPath, {
            mediaType: 'video',
            downloadQuality: 'original',
          })
          if (dl?.filePath && fs.existsSync(dl.filePath) && fs.statSync(dl.filePath).size > 256) {
            return {
              ok: true,
              localPath: dl.filePath,
              sha256: sha256File(dl.filePath),
              remoteMediaId: input.remoteMediaId,
            }
          }
        }
        return {
          ok: false,
          errorCode: 'FLOW_DOWNLOAD_NO_ASSET',
          errorMessage: 'Nenhum asset de vídeo disponível para download no job remoto Flow.',
          retryable: true,
        }
      } catch (err) {
        return {
          ok: false,
          errorCode: 'FLOW_DOWNLOAD_INTERRUPTED',
          errorMessage: err instanceof Error ? err.message : String(err),
          retryable: true,
        }
      }
    },
  }
}

export class FlowExpansionQueueBridge {
  private readonly governor: FlowDispatchGovernor
  private readonly providerAdapter: FlowExpansionProviderAdapter
  private readonly mediaIntel: MediaIntelligenceService
  private readonly qcEvaluator?: FlowExpansionMediaQcEvaluator
  private videoQcEvaluator?: FlowExpansionMediaQcEvaluator
  private readonly pollIntervalMs: number
  private readonly maxPollCycles: number
  private readonly maxConsecutiveTransientPollErrors: number
  private readonly unboundProjectRequests = new Map<string, Promise<CinematicBrollExpansionRequestRecord>>()

  constructor(deps: {
    governor?: FlowDispatchGovernor
    providerAdapter?: FlowExpansionProviderAdapter
    flowService?: FlowSceneAndBrollService
    mediaIntel?: MediaIntelligenceService
    qcEvaluator?: FlowExpansionMediaQcEvaluator
    pollIntervalMs?: number
    maxPollCycles?: number
    maxConsecutiveTransientPollErrors?: number
  } = {}) {
    this.governor = deps.governor ?? getSharedFlowDispatchGovernor()
    this.providerAdapter =
      deps.providerAdapter ?? createDefaultFlowExpansionProviderAdapter(deps.flowService ?? defaultFlowSceneAndBrollService)
    this.mediaIntel = deps.mediaIntel ?? new MediaIntelligenceService()
    this.qcEvaluator = deps.qcEvaluator
    this.pollIntervalMs = deps.pollIntervalMs ?? 3_000
    this.maxPollCycles = deps.maxPollCycles ?? 600
    this.maxConsecutiveTransientPollErrors = Math.max(1, deps.maxConsecutiveTransientPollErrors ?? 12)
  }

  getGovernor(): FlowDispatchGovernor {
    return this.governor
  }

  setVideoQcEvaluator(evaluator: FlowExpansionMediaQcEvaluator): void {
    this.videoQcEvaluator = evaluator
  }

  /** Descreve o motivo real pelo qual uma cena da expansão está aguardando na fila global do Flow. */
  getQueueWaitReason(queueRunKey: string, expansionId: string): string | null {
    const snap = this.governor.getSnapshot()
    const match = snap.waiting.find(
      (w) => w.runId === queueRunKey && w.targetKey.includes(`:${expansionId}:`),
    )
    if (!match) return null
    return match.heldReason ?? 'Aguardando vaga na fila global do Flow'
  }

  /**
   * Reconcilia ou recupera com segurança o vínculo único da produção com o projeto remoto Google Flow (Seção 12).
   * Jamais cria projeto diferente para cada cena; recupera de `ai_studio_flow_project_bindings`,
   * `ai_studio_reference_graphs`, `ai_studio_cost_ledger` e lista remota autenticada antes de permitir criação.
   */
  async resolveOrRecoverRemoteFlowBinding(input: {
    runId: string | null
    productionId: string
    ownerUserId: string
    projectName: string
    explicitFlowProjectId?: string | null
    allowSafeCreateWhenProvenAbsent?: boolean
  }): Promise<FlowExpansionBindingResolution> {
    const runKey = input.runId?.trim() || input.productionId
    const expectedTitle = `Atlas AI Studio — ${input.projectName.trim()}`

    // 1. Vínculo explícito fornecido
    if (input.explicitFlowProjectId?.trim()) {
      const id = input.explicitFlowProjectId.trim()
      const url = buildFlowProjectUrl(id)
      let existingTitle: string | null = null
      try {
        const existing = persistentProductionQueueStore.getFlowProjectBinding(runKey)
        if (existing?.flowProjectId?.trim().toLowerCase() === id.toLowerCase() && existing.flowProjectTitle?.trim()) {
          existingTitle = existing.flowProjectTitle.trim()
        }
      } catch {
        /* banco ainda não inicializado em teste isolado */
      }
      const resolvedTitle = existingTitle || expectedTitle
      this.safeUpsertBinding({
        runId: runKey,
        ownerUserId: input.ownerUserId,
        projectId: input.productionId,
        flowProjectId: id,
        flowProjectTitle: resolvedTitle,
        flowProjectUrl: url,
        event: 'expansion_binding_verified',
      })
      return {
        ok: true,
        flowProjectId: id,
        flowProjectTitle: resolvedTitle,
        flowProjectUrl: url,
        accountId: null,
        recoveredFrom: 'flow_project_bindings',
        reason: `Vínculo Flow ativo reutilizado (${id}).`,
      }
    }

    // 2. Tabela canônica `ai_studio_flow_project_bindings`
    try {
      const existing = persistentProductionQueueStore.getFlowProjectBinding(runKey)
      if (existing?.flowProjectId?.trim()) {
        return {
          ok: true,
          flowProjectId: existing.flowProjectId.trim(),
          flowProjectTitle: existing.flowProjectTitle || expectedTitle,
          flowProjectUrl: existing.flowProjectUrl || buildFlowProjectUrl(existing.flowProjectId),
          accountId: existing.accountId ?? null,
          recoveredFrom: 'flow_project_bindings',
          reason: `Projeto remoto Flow existente reutilizado (${existing.flowProjectTitle || existing.flowProjectId}).`,
        }
      }
    } catch {
      /* banco ainda não inicializado em teste isolado */
    }

    // 3. Reconciliação de produções legadas via `ai_studio_reference_graphs` (ex.: O Primeiro Choro do Rei!)
    try {
      if (input.runId && typeof aiStudioRepository.getVisualDependencyGraph === 'function') {
        const graph = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)
        if (graph?.flowProjectId?.trim()) {
          const id = graph.flowProjectId.trim()
          const title = graph.flowProjectTitle?.trim() || expectedTitle
          const url = buildFlowProjectUrl(id)
          this.safeUpsertBinding({
            runId: runKey,
            ownerUserId: input.ownerUserId,
            projectId: input.productionId,
            flowProjectId: id,
            flowProjectTitle: title,
            flowProjectUrl: url,
            event: 'expansion_binding_recovered_from_graph',
          })
          return {
            ok: true,
            flowProjectId: id,
            flowProjectTitle: title,
            flowProjectUrl: url,
            accountId: null,
            recoveredFrom: 'visual_dependency_graph',
            reason: `Vínculo remoto Flow recuperado do grafo de referências (${title} · ${id}) e persistido.`,
          }
        }
      }
    } catch {
      /* ignore */
    }

    // 4. Reconciliação via histórico do `ai_studio_cost_ledger`
    try {
      if (input.runId && typeof aiStudioRepository.listCostLedgerByRun === 'function') {
        const entries = aiStudioRepository.listCostLedgerByRun(input.runId)
        for (const entry of entries) {
          const meta = (entry.metadata ?? {}) as Record<string, unknown>
          const fid = typeof meta.flowProjectId === 'string' ? meta.flowProjectId.trim() : ''
          if (fid) {
            const url = buildFlowProjectUrl(fid)
            this.safeUpsertBinding({
              runId: runKey,
              ownerUserId: input.ownerUserId,
              projectId: input.productionId,
              flowProjectId: fid,
              flowProjectTitle: expectedTitle,
              flowProjectUrl: url,
              accountId: typeof meta.accountId === 'string' ? meta.accountId : null,
              event: 'expansion_binding_recovered_from_ledger',
            })
            return {
              ok: true,
              flowProjectId: fid,
              flowProjectTitle: expectedTitle,
              flowProjectUrl: url,
              accountId: typeof meta.accountId === 'string' ? meta.accountId : null,
              recoveredFrom: 'cost_ledger',
              reason: `Vínculo remoto Flow recuperado do histórico de gerações da produção (${fid}).`,
            }
          }
        }
      }
    } catch {
      /* ignore */
    }

    // 5. Reconciliação contra a conta autenticada (`listFlowProjects`) buscando o título canônico da produção
    const remoteProjects = await this.providerAdapter.listFlowProjects()
    const normExpected = normalizeTitle(expectedTitle)
    const matchedRemote = remoteProjects.find((p) => {
      return Boolean(p.id) && normalizeTitle(p.title) === normExpected
    })

    if (matchedRemote) {
      let conflictOtherRun = false
      try {
        const other = persistentProductionQueueStore.findOtherRunBoundToFlowProject(matchedRemote.id, runKey)
        if (other) conflictOtherRun = true
      } catch {
        /* ignore */
      }
      if (!conflictOtherRun) {
        const url = matchedRemote.url ?? buildFlowProjectUrl(matchedRemote.id)
        this.safeUpsertBinding({
          runId: runKey,
          ownerUserId: input.ownerUserId,
          projectId: input.productionId,
          flowProjectId: matchedRemote.id,
          flowProjectTitle: matchedRemote.title || expectedTitle,
          flowProjectUrl: url,
          event: 'expansion_binding_recovered_from_remote_list',
        })
        return {
          ok: true,
          flowProjectId: matchedRemote.id,
          flowProjectTitle: matchedRemote.title || expectedTitle,
          flowProjectUrl: url,
          accountId: null,
          recoveredFrom: 'remote_project_list',
          reason: `Projeto remoto Flow reconciliado na conta autenticada ("${matchedRemote.title}" · ${matchedRemote.id}).`,
        }
      }
    }

    // 6. Criação segura somente quando comprovadamente ausente e explicitamente autorizada
    if (input.allowSafeCreateWhenProvenAbsent) {
      return {
        ok: true,
        flowProjectId: null,
        flowProjectTitle: expectedTitle,
        flowProjectUrl: null,
        accountId: null,
        recoveredFrom: 'safe_new_project_allowed',
        reason: `Nenhum projeto remoto prévio localizado para "${input.projectName}"; criação única de "${expectedTitle}" autorizada na primeira geração.`,
      }
    }

    return {
      ok: false,
      flowProjectId: null,
      flowProjectTitle: null,
      flowProjectUrl: null,
      accountId: null,
      recoveredFrom: 'conflict_or_missing',
      reason: `Vínculo remoto Flow ausente para "${input.projectName}" e não localizado na conta autenticada.`,
    }
  }

  /**
   * Valida modelo, modalidade e política financeira contra as capacidades reais da conta (zero fallback pago silencioso!).
   */
  async validateModelAndModalityAgainstAccount(input: {
    selectedModel: string
    generationStrategy: CinematicBrollExpansionRequestRecord['generationStrategy']
    requiresIdentityContinuity: boolean
    hasSuitableExistingReference: boolean
    allowFlowNewImages: boolean
    flowModalityPolicy: 'auto' | 'free_only' | 'allow_paid'
    requestedDurationSec: number
  }): Promise<{
    allowed: boolean
    resolvedModel: string
    resolvedStrategy: CinematicBrollExpansionRequestRecord['generationStrategy']
    resolvedModality: CinematicBrollExpansionRequestRecord['selectedModality']
    supportedDurationSec: number
    quotedCredits: number | null
    errorCode: string | null
    reason: string
  }> {
    let caps = await this.providerAdapter.getCapabilities({ forceRefresh: false })
    if (caps && typeof caps.maxConcurrency === 'number' && caps.maxConcurrency >= 1) {
      this.governor.syncProviderReportedCapacity(caps.maxConcurrency, caps.sameProjectImageConcurrency)
    }
    if (!caps) {
      if (input.flowModalityPolicy === 'free_only') {
        return {
          allowed: false,
          resolvedModel: input.selectedModel,
          resolvedStrategy: input.generationStrategy,
          resolvedModality: input.generationStrategy === 'text_to_video' ? 'text_to_video' : 'image_to_video',
          supportedDurationSec: input.requestedDurationSec,
          quotedCredits: null,
          errorCode: 'FLOW_CAPABILITIES_UNCONFIRMED_FOR_FREE_ONLY',
          reason: 'Política free_only exige confirmação de capacidades do FlowPilot (0 créditos) antes do envio; bloqueado em fail-closed.',
        }
      }
      // Quando não há capabilities sondadas ainda (ex.: sessão offline antes do preflight do FlowService),
      // respeita estritamente a estratégia escolhida sem jamais promover fallback pago silencioso.
      return {
        allowed: true,
        resolvedModel: input.selectedModel,
        resolvedStrategy: input.generationStrategy,
        resolvedModality: input.generationStrategy === 'text_to_video' ? 'text_to_video' : 'image_to_video',
        supportedDurationSec: input.requestedDurationSec,
        quotedCredits: null,
        errorCode: null,
        reason: 'Capacidades serão reconfirmadas no preflight do FlowPilot sem fallback pago silencioso.',
      }
    }

    const normalizeModelKey = (raw: string) =>
      raw
        .trim()
        .toLowerCase()
        .replace(/\s+/g, ' ')

    type FlowModelEntry = FlowProviderCapabilities['directVideo']['models'][number]
    const mergeModalityModels = (
      discovered: FlowModelEntry[] | undefined,
      catalog: FlowModelEntry[] | undefined,
    ): FlowModelEntry[] => {
      const map = new Map<string, FlowModelEntry>()
      for (const m of discovered ?? []) {
        const key = normalizeModelKey(m.id)
        if (key && !map.has(key)) map.set(key, m)
      }
      for (const m of catalog ?? []) {
        const key = normalizeModelKey(m.id)
        if (key && !map.has(key)) map.set(key, m)
      }
      return Array.from(map.values())
    }

    const matchModel = (list: FlowModelEntry[]): FlowModelEntry | null => {
      const wanted = normalizeModelKey(input.selectedModel)
      return (
        list.find((m) => normalizeModelKey(m.id) === wanted) ??
        list.find((m) => m.label && normalizeModelKey(m.label) === wanted) ??
        null
      )
    }

    let directModels = mergeModalityModels(caps.directVideo.discoveredModels, caps.directVideo.models)
    let i2vModels = mergeModalityModels(caps.imageToVideo.discoveredModels, caps.imageToVideo.models)
    let directMatch = matchModel(directModels)
    let i2vMatch = matchModel(i2vModels)

    // Se sonda rápida (`forceRefresh: false`) veio parcial ou em cache desatualizado, revalida uma vez com `forceRefresh: true`
    if (!directMatch && !i2vMatch) {
      const refreshed = await this.providerAdapter.getCapabilities({ forceRefresh: true }).catch(() => null)
      if (refreshed) {
        caps = refreshed
        directModels = mergeModalityModels(caps.directVideo.discoveredModels, caps.directVideo.models)
        i2vModels = mergeModalityModels(caps.imageToVideo.discoveredModels, caps.imageToVideo.models)
        directMatch = matchModel(directModels)
        i2vMatch = matchModel(i2vModels)
      }
    }

    // Se o FlowPilot está ocupado em outro job e não conseguiu listar nenhum modelo, delega ao preflight retryable em vez de bloquear permanentemente!
    if (!directMatch && !i2vMatch && caps.busyWithRunningJob && directModels.length === 0 && i2vModels.length === 0) {
      return {
        allowed: true,
        resolvedModel: input.selectedModel,
        resolvedStrategy: input.generationStrategy,
        resolvedModality: input.generationStrategy === 'text_to_video' ? 'text_to_video' : 'image_to_video',
        supportedDurationSec: input.requestedDurationSec,
        quotedCredits: null,
        errorCode: null,
        reason: 'FlowPilot ocupado durante sonda de capacidades; modelo será confirmado no preflight sem fallback pago silencioso.',
      }
    }

    if (!directMatch && !i2vMatch) {
      return {
        allowed: false,
        resolvedModel: input.selectedModel,
        resolvedStrategy: input.generationStrategy,
        resolvedModality: input.generationStrategy === 'text_to_video' ? 'text_to_video' : 'image_to_video',
        supportedDurationSec: input.requestedDurationSec,
        quotedCredits: null,
        errorCode: 'FLOW_MODEL_UNAVAILABLE',
        reason: `Modelo "${input.selectedModel}" indisponível na conta Google Flow atual. Fallback pago silencioso bloqueado.`,
      }
    }

    const stratCheck = selectOptimalFlowStrategy({
      requiresIdentityContinuity: input.requiresIdentityContinuity,
      hasSuitableExistingReference: input.hasSuitableExistingReference,
      allowFlowNewImages: input.allowFlowNewImages,
      modelSupportsDirectTextToVideo: Boolean(directMatch),
      modelSupportsImageToVideo: Boolean(i2vMatch),
    })

    if (!stratCheck.allowed) {
      return {
        allowed: false,
        resolvedModel: input.selectedModel,
        resolvedStrategy: stratCheck.strategy,
        resolvedModality: stratCheck.modality,
        supportedDurationSec: input.requestedDurationSec,
        quotedCredits: null,
        errorCode: 'FLOW_MODALITY_UNAVAILABLE',
        reason: stratCheck.blockReason ?? 'Modalidade indisponível na conta Google Flow.',
      }
    }

    const activeMatch = stratCheck.modality === 'text_to_video' ? directMatch! : i2vMatch!
    const durations = activeMatch.durations && activeMatch.durations.length > 0 ? activeMatch.durations : [8]
    const supportedDurationSec = durations.includes(input.requestedDurationSec)
      ? input.requestedDurationSec
      : durations.includes(8)
        ? 8
        : durations[0]!

    let quotedCredits: number | null = null
    if (typeof activeMatch.credits === 'number') {
      quotedCredits = activeMatch.credits
    } else if (activeMatch.credits && typeof activeMatch.credits === 'object') {
      const v = activeMatch.credits[`${supportedDurationSec}s`] ?? Object.values(activeMatch.credits)[0]
      if (typeof v === 'number') quotedCredits = v
    }

    // Invariante Seção 13 & Teste 16: NUNCA usar fallback pago silenciosamente!
    if (input.flowModalityPolicy === 'free_only' && quotedCredits != null && quotedCredits > 0) {
      return {
        allowed: false,
        resolvedModel: activeMatch.id,
        resolvedStrategy: stratCheck.strategy,
        resolvedModality: stratCheck.modality,
        supportedDurationSec,
        quotedCredits,
        errorCode: 'FLOW_PAID_FALLBACK_BLOCKED',
        reason: `Modelo "${activeMatch.id}" custa ${quotedCredits} crédito(s) e a produção está em modalidade gratuita (free_only). Fallback pago silencioso bloqueado.`,
      }
    }

    return {
      allowed: true,
      resolvedModel: activeMatch.id,
      resolvedStrategy: stratCheck.strategy,
      resolvedModality: stratCheck.modality,
      supportedDurationSec,
      quotedCredits,
      errorCode: null,
      reason: `${stratCheck.rationale} Modelo "${activeMatch.id}" (${supportedDurationSec}s) confirmado.`,
    }
  }

  /**
   * Executa inspeção real (FFmpeg + avaliador multimodal opcional) sobre mídia gerada (Seção 17),
   * diferenciando rigorosamente falha técnica do avaliador (`evaluator_technical_error`) de
   * reprovação artística (`rejected`).
   */
  async inspectGeneratedMediaWithFiveStateQc(input: {
    mediaPath: string
    kind: 'image' | 'video'
    request: CinematicBrollExpansionRequestRecord
    previousEvalAttempts?: number
  }): Promise<CinematicExpansionQcResult> {
    const evalAttempt = (input.previousEvalAttempts ?? 0) + 1
    const now = new Date().toISOString()

    if (!fs.existsSync(input.mediaPath) || fs.statSync(input.mediaPath).size < 256) {
      return {
        state: 'rejected',
        evaluatedAt: now,
        inspectorEngine: 'atlas-ffmpeg-media-intelligence',
        technicalChecks: {
          fileIntegrityOk: false,
          durationSec: null,
          width: null,
          height: null,
          fps: null,
          hasBlackFrames: true,
          hasFrozenFrames: true,
          meanLuma: null,
          blurScore: null,
          motionDetected: false,
        },
        artisticChecks: {
          relevanceToSong: false,
          naturalMotion: false,
          temporalConsistency: false,
          visualBibleCoherence: false,
          characterAndAnatomyStable: false,
          noOutOfSyncMouthing: true,
          originalRelativeToExisting: null,
        },
        issues: ['Arquivo de mídia ausente ou corrompido em disco.'],
        replanHint: 'Verificar download/geração e produzir cena limpa.',
        evaluatorErrorMessage: null,
        evaluationAttemptsOnSameMedia: evalAttempt,
      }
    }

    const technicalChecks: CinematicExpansionQcResult['technicalChecks'] = {
      fileIntegrityOk: true,
      durationSec: null,
      width: null,
      height: null,
      fps: null,
      hasBlackFrames: false,
      hasFrozenFrames: false,
      meanLuma: null,
      blurScore: null,
      motionDetected: true,
    }

    const technicalIssues: string[] = []

    if (input.kind === 'video') {
      try {
        const probed = await probeVideo(input.mediaPath)
        technicalChecks.durationSec = probed.duration
        technicalChecks.width = probed.width
        technicalChecks.height = probed.height
        technicalChecks.fps = probed.fps

        // Sonda visual real via MediaIntelligenceService (signalstats, blurdetect, freezedetect)
        const inspected = await this.mediaIntel
          .inspectVideoFile({
            assetId: input.request.expansionId,
            videoPath: input.mediaPath,
            outputDir: path.join(path.dirname(input.mediaPath), 'qc'),
            generateContactSheet: false,
            extractFramesCount: 2,
          })
          .catch(() => null)

        if (inspected) {
          technicalChecks.meanLuma = inspected.meanLuma
          technicalChecks.blurScore = inspected.sharpnessScore
          technicalChecks.hasFrozenFrames = inspected.frozenIntervals.length > 0
          technicalChecks.hasBlackFrames = inspected.meanLuma != null && inspected.meanLuma < 8
          technicalChecks.motionDetected = !technicalChecks.hasFrozenFrames
        }

        if (probed.duration < 0.8) {
          technicalIssues.push(`Duração do vídeo insuficiente (${probed.duration.toFixed(2)}s).`)
        }
        if (technicalChecks.hasBlackFrames) {
          technicalIssues.push(`Quadros excessivamente escuros/pretos detectados (YAVG=${technicalChecks.meanLuma}).`)
        }
        if (technicalChecks.hasFrozenFrames) {
          technicalIssues.push('Quadros congelados (freezedetect) detectados no B-roll gerado.')
        }
      } catch (err) {
        // Falha técnica do probe/avaliador (não reprova arte nem dispara regeneração paga!)
        return {
          state: 'evaluator_technical_error',
          evaluatedAt: now,
          inspectorEngine: 'atlas-ffmpeg-media-intelligence',
          technicalChecks,
          artisticChecks: {
            relevanceToSong: null,
            naturalMotion: null,
            temporalConsistency: null,
            visualBibleCoherence: null,
            characterAndAnatomyStable: null,
            noOutOfSyncMouthing: true,
            originalRelativeToExisting: null,
          },
          issues: [],
          replanHint: null,
          evaluatorErrorMessage: err instanceof Error ? err.message : String(err),
          evaluationAttemptsOnSameMedia: evalAttempt,
        }
      }
    }

    const evaluator = input.kind === 'video' ? this.videoQcEvaluator ?? this.qcEvaluator : this.qcEvaluator
    if (evaluator && technicalIssues.length === 0) {
      try {
        const evalRes = await evaluator.evaluateMedia({
          mediaPath: input.mediaPath,
          kind: input.kind,
          request: input.request,
          technicalMetrics: technicalChecks,
        })
        if (evalRes.state === 'evaluator_technical_error' || evalRes.state === 'inconclusive') {
          return {
            state: evalRes.state,
            evaluatedAt: now,
            inspectorEngine: 'atlas-multimodal-expansion-qc',
            technicalChecks,
            artisticChecks: {
              relevanceToSong: null,
              naturalMotion: null,
              temporalConsistency: null,
              visualBibleCoherence: null,
              characterAndAnatomyStable: null,
              noOutOfSyncMouthing: true,
              originalRelativeToExisting: null,
            },
            issues: [],
            replanHint: null,
            evaluatorErrorMessage: evalRes.evaluatorErrorMessage ?? 'Erro técnico temporário no avaliador QC.',
            evaluationAttemptsOnSameMedia: evalAttempt,
          }
        }
        const mergedIssues = [...technicalIssues, ...(evalRes.issues ?? [])]
        const finalState: ExpansionQcCanonicalState =
          technicalIssues.length > 0 && evalRes.state === 'approved' ? 'rejected' : evalRes.state
        return {
          state: finalState,
          evaluatedAt: now,
          inspectorEngine: 'atlas-multimodal-expansion-qc',
          technicalChecks,
          artisticChecks: {
            relevanceToSong: evalRes.artisticChecks?.relevanceToSong ?? (finalState === 'approved'),
            naturalMotion: evalRes.artisticChecks?.naturalMotion ?? !technicalChecks.hasFrozenFrames,
            temporalConsistency: evalRes.artisticChecks?.temporalConsistency ?? !technicalChecks.hasFrozenFrames,
            visualBibleCoherence: evalRes.artisticChecks?.visualBibleCoherence ?? (finalState === 'approved'),
            characterAndAnatomyStable: evalRes.artisticChecks?.characterAndAnatomyStable ?? (finalState === 'approved'),
            noOutOfSyncMouthing: evalRes.artisticChecks?.noOutOfSyncMouthing ?? true,
            originalRelativeToExisting: evalRes.artisticChecks?.originalRelativeToExisting ?? (finalState === 'approved'),
          },
          issues: mergedIssues,
          replanHint: evalRes.replanHint ?? null,
          evaluatorErrorMessage: null,
          evaluationAttemptsOnSameMedia: evalAttempt,
        }
      } catch (err) {
        return {
          state: 'evaluator_technical_error',
          evaluatedAt: now,
          inspectorEngine: 'atlas-multimodal-expansion-qc',
          technicalChecks,
          artisticChecks: {
            relevanceToSong: null,
            naturalMotion: null,
            temporalConsistency: null,
            visualBibleCoherence: null,
            characterAndAnatomyStable: null,
            noOutOfSyncMouthing: true,
            originalRelativeToExisting: null,
          },
          issues: [],
          replanHint: null,
          evaluatorErrorMessage: err instanceof Error ? err.message : String(err),
          evaluationAttemptsOnSameMedia: evalAttempt,
        }
      }
    }

    const passed = technicalIssues.length === 0
    return {
      state: passed ? 'approved' : 'rejected',
      evaluatedAt: now,
      inspectorEngine: 'atlas-ffmpeg-technical-only',
      technicalChecks,
      artisticChecks: {
        relevanceToSong: null,
        naturalMotion: null,
        temporalConsistency: null,
        visualBibleCoherence: null,
        characterAndAnatomyStable: null,
        noOutOfSyncMouthing: true,
        originalRelativeToExisting: null,
      },
      issues: technicalIssues,
      replanHint: passed
        ? 'Aprovado apenas tecnicamente (FFmpeg); o agente editor deve inspecionar visualmente via extract_frames antes de inserir na timeline.'
        : 'Replanejar iluminação, enquadramento e fluidez de movimento.',
      evaluatorErrorMessage: null,
      evaluationAttemptsOnSameMedia: evalAttempt,
    }
  }

  /**
   * Executa o ciclo operacional completo de UMA solicitação de expansão no Google Flow:
   * - Idempotência / recuperação sem duplicação caso já exista `remoteVideoJobId` ou mídia remota;
   * - Estratégia A (T2V), B (novo frame + QC -> I2V) ou C (referência existente -> I2V);
   * - Fila global `FlowDispatchGovernor` (priority `'batch'`, justo entre produções, manual tem prioridade);
   * - Download recuperável + QC 5 estados + reavaliação técnica sobre a mesma mídia + replanejamento artístico!
   */
  async executeSingleExpansionRequest(input: ExecuteExpansionRequestInput): Promise<CinematicBrollExpansionRequestRecord> {
    if (input.request.remoteFlowProjectId || input.signal?.aborted) return this.executeExpansionRequest(input)

    const runKey = input.request.runId?.trim() || input.request.productionId
    let previous = this.unboundProjectRequests.get(runKey)
    while (previous && !input.signal?.aborted) {
      await previous.catch(() => undefined)
      previous = this.unboundProjectRequests.get(runKey)
    }
    if (input.signal?.aborted) return this.executeExpansionRequest(input)

    const execution = this.executeExpansionRequest(input)
    this.unboundProjectRequests.set(runKey, execution)
    try {
      return await execution
    } finally {
      if (this.unboundProjectRequests.get(runKey) === execution) this.unboundProjectRequests.delete(runKey)
    }
  }

  private async executeExpansionRequest(input: ExecuteExpansionRequestInput): Promise<CinematicBrollExpansionRequestRecord> {
    let current = { ...input.request }
    const runKey = current.runId?.trim() || current.productionId
    const queueRunKey = buildExpansionQueueRunKey(current)
    const dispatchPriority: 'manual' | 'batch' = input.dispatchPriority ?? 'manual'
    const emit = (patch: Partial<CinematicBrollExpansionRequestRecord>) => {
      current = {
        ...current,
        ...patch,
        updatedAt: new Date().toISOString(),
      }
      input.onUpdate(current)
      return current
    }
    const pushAttempt = (attempt: Omit<CinematicExpansionAttemptRecord, 'attemptNumber' | 'at'>) => {
      const rec: CinematicExpansionAttemptRecord = {
        ...attempt,
        attemptNumber: current.attempts.length + 1,
        at: new Date().toISOString(),
      }
      return emit({ attempts: [...current.attempts, rec] })
    }

    const updateProject = (flowProjectId: string) => emit({
      remoteFlowProjectId: flowProjectId,
      remoteFlowProjectUrl: buildFlowProjectUrl(flowProjectId),
    })
    const prepareSubmission = async () => {
      if (current.remoteFlowProjectId) return { flowProjectId: current.remoteFlowProjectId }
      const target = await this.prepareExpansionProject(input, runKey)
      if (target?.flowProjectId) updateProject(target.flowProjectId)
      return target
    }
    const saveSubmissionProject = async (
      target: ExpansionFlowProjectTarget,
      result: { ok: boolean; remoteJobId?: string | null; remoteFlowProjectId?: string | null; submittedToFlow?: boolean },
    ) => {
      if (!target.flowNewProjectTitle) return
      const projectId = await this.saveExpansionProjectCreation(input, runKey, result, target.flowNewProjectTitle)
      if (projectId) updateProject(projectId)
    }

    const queueItemId = `expq_${current.expansionId}`
    const pauseForProject = () => {
      if (input.signal?.aborted) {
        const status = this.governor.isRunPaused(queueRunKey) ? 'paused' : 'cancelled'
        this.safeUpdatePersistentQueue(queueItemId, status, null)
        return emit({ status })
      }
      const reason = 'O Atlas aguarda a confirmação do projeto do Google Flow. Retome a geração para verificar o vínculo e continuar.'
      this.safeUpdatePersistentQueue(queueItemId, 'paused', reason)
      return emit({ status: 'paused', errorMessage: reason })
    }
    this.safeEnqueuePersistentQueue({
      id: queueItemId,
      queueKind: 'flow_video',
      ownerUserId: input.ownerUserId,
      projectId: current.productionId,
      runId: runKey,
      targetKey: buildExpansionTargetKey(runKey, 'video', current.expansionId),
      priority: dispatchPriority === 'manual' ? 10 : 100,
      payload: {
        expansionId: current.expansionId,
        sceneId: current.sceneId,
        strategy: current.generationStrategy,
        remoteFlowProjectId: current.remoteFlowProjectId,
      },
    })

    // 1. Validar modelo & modalidade contra a conta antes de enfileirar (zero fallback pago silencioso)
    const modelCheck = await this.validateModelAndModalityAgainstAccount({
      selectedModel: current.selectedModel,
      generationStrategy: current.generationStrategy,
      requiresIdentityContinuity: current.requiresIdentityContinuity,
      hasSuitableExistingReference: Boolean(current.reusedReferencePath && fs.existsSync(current.reusedReferencePath)),
      allowFlowNewImages: input.allowFlowNewImages,
      flowModalityPolicy: input.flowModalityPolicy,
      requestedDurationSec: current.supportedModelDurationSec,
    })

    if (!modelCheck.allowed) {
      pushAttempt({
        stage: 'video',
        strategy: current.generationStrategy,
        promptFingerprint: promptFingerprint(current.videoPrompt),
        remoteJobId: null,
        remoteMediaId: null,
        outcome: 'provider_error',
        failureKind: 'policy_or_fatal',
        errorCode: modelCheck.errorCode,
        note: modelCheck.reason,
      })
      this.safeUpdatePersistentQueue(queueItemId, 'failed', modelCheck.reason)
      return emit({
        status: 'blocked_policy',
        errorMessage: modelCheck.reason,
      })
    }

    emit({
      selectedModel: modelCheck.resolvedModel,
      generationStrategy: modelCheck.resolvedStrategy,
      selectedModality: modelCheck.resolvedModality,
      supportedModelDurationSec: modelCheck.supportedDurationSec,
    })

    // 2. Ciclo controlado por tentativas (com proteção contra geração duplicada e loop infinito)
    for (let round = 1; round <= Math.max(1, current.maxAttempts); round += 1) {
      if (input.signal?.aborted || this.governor.isRunPaused(queueRunKey)) {
        const paused = this.governor.isRunPaused(queueRunKey)
        this.safeUpdatePersistentQueue(queueItemId, paused ? 'paused' : 'cancelled', null)
        return emit({ status: paused ? 'paused' : 'cancelled' })
      }

      // 2A. Verificar se já existe mídia baixada localmente aguardando QC (retomada após falha técnica do QC)
      let downloadedVideoPath =
        current.resultingAssets.videoPath && fs.existsSync(current.resultingAssets.videoPath)
          ? current.resultingAssets.videoPath
          : null

      // 2B. Se NÃO há vídeo local ainda, verificar primeiro se já existe job remoto submetido (anti-duplicação!)
      if (!downloadedVideoPath && current.remoteVideoJobId) {
        const recovered = await this.recoverOrPollExistingVideoJob({
          request: current,
          ownerUserId: input.ownerUserId,
          flowProjectTitle: input.flowProjectTitle,
          outputDir: input.outputDir,
          signal: input.signal,
          onUpdate: (next) => {
            current = next
            input.onUpdate(current)
          },
        })
        if (recovered.aborted) {
          const paused = this.governor.isRunPaused(queueRunKey)
          return emit({ status: paused ? 'paused' : 'cancelled' })
        }
        if (recovered.localPath) {
          downloadedVideoPath = recovered.localPath
        } else if (!recovered.canSafelyResubmit) {
          // Fail-closed: mantém job remoto sob reconciliação sem duplicar gasto!
          return emit({
            status: recovered.stillRunning ? 'generating_video' : 'failed',
            errorMessage: recovered.note,
          })
        } else {
          // Confirmado falha definitiva / not_found -> limpa remoteVideoJobId para nova tentativa limpa
          emit({ remoteVideoJobId: null, providerAcceptedAt: null })
        }
      }

      // 2C. Se não havia job remoto nem vídeo local, executar estratégia A / B / C respeitando o governador global
      if (!downloadedVideoPath) {
        let startFramePath: string | null = null

        if (current.generationStrategy === 'image_to_video_existing_ref') {
          startFramePath = current.reusedReferencePath
        } else if (current.generationStrategy === 'image_to_video_new_frame') {
          if (current.resultingAssets.generatedImagePath && fs.existsSync(current.resultingAssets.generatedImagePath)) {
            startFramePath = current.resultingAssets.generatedImagePath
          } else {
            emit({ status: 'awaiting_queue' })
            let imgLease: FlowDispatchLease | null = null
            try {
              imgLease = await this.governor.acquire({
                runId: queueRunKey,
                kind: 'image',
                priority: dispatchPriority,
                targetKey: buildExpansionTargetKey(runKey, 'image', `${current.expansionId}:r${round}`),
                projectLane: current.remoteFlowProjectId ?? runKey,
                label: `Expansão Frame ${current.sceneId}`,
                signal: input.signal,
              })
              const target = await prepareSubmission()
              if (!target) {
                imgLease.release({ ok: false, submittedToFlow: false })
                return pauseForProject()
              }
              const imgRes = await this.providerAdapter.submitImageFrame({
                request: current,
                ownerUserId: input.ownerUserId,
                ...target,
                imagePrompt: current.imagePrompt || current.videoPrompt,
                outputDir: input.outputDir,
                expectedFreeOnly: input.flowModalityPolicy === 'free_only',
              })
              imgLease.release({
                ok: imgRes.ok,
                category: imgRes.errorCategory ?? null,
                submittedToFlow: imgRes.submittedToFlow ?? imgRes.ok,
              })
              imgLease = null
              await saveSubmissionProject(target, imgRes)

              if (!imgRes.ok || !imgRes.outputImagePath) {
                pushAttempt({
                  stage: 'image',
                  strategy: current.generationStrategy,
                  promptFingerprint: promptFingerprint(current.imagePrompt || current.videoPrompt),
                  remoteJobId: imgRes.remoteJobId ?? null,
                  remoteMediaId: null,
                  outcome: 'provider_error',
                  failureKind: imgRes.retryable ? 'provider_transient' : 'policy_or_fatal',
                  errorCode: imgRes.errorCode ?? 'FLOW_IMAGE_FAILED',
                  note: imgRes.errorMessage ?? 'Falha ao gerar imagem de referência.',
                })
                if (!imgRes.retryable || round >= current.maxAttempts) {
                  this.safeUpdatePersistentQueue(queueItemId, 'failed', imgRes.errorMessage ?? null)
                  return emit({ status: 'failed', errorMessage: imgRes.errorMessage ?? 'Falha ao gerar frame.' })
                }
                continue
              }

              emit({
                status: 'inspecting_image',
                remoteImageJobId: imgRes.remoteJobId ?? null,
                providerAcceptedAt: imgRes.acceptedAt ?? new Date().toISOString(),
                resultingAssets: { ...current.resultingAssets, generatedImagePath: imgRes.outputImagePath },
              })

              // Inspeciona imagem gerada (diferenciando erro técnico de reprovação artística)
              const imgQc = await this.inspectWithTechnicalErrorRecovery({
                mediaPath: imgRes.outputImagePath,
                kind: 'image',
                request: current,
              })
              if (imgQc.state !== 'approved') {
                pushAttempt({
                  stage: 'image',
                  strategy: current.generationStrategy,
                  promptFingerprint: promptFingerprint(current.imagePrompt || current.videoPrompt),
                  remoteJobId: imgRes.remoteJobId ?? null,
                  remoteMediaId: null,
                  outcome: 'qc_rejected',
                  failureKind: imgQc.state === 'evaluator_technical_error' ? 'evaluator_technical_error' : 'artistic_rejection',
                  errorCode: imgQc.state === 'evaluator_technical_error' ? 'QC_EVALUATOR_ERROR' : 'IMAGE_QC_REJECTED',
                  note: imgQc.issues.join('; ') || imgQc.evaluatorErrorMessage || 'Imagem reprovada no QC.',
                })
                if (round < current.maxAttempts) {
                  const replanned = buildIntelligentReplanPrompt({
                    previousVideoPrompt: current.videoPrompt,
                    previousImagePrompt: current.imagePrompt,
                    attemptNumber: round,
                    qcIssues: imgQc.issues,
                    replanHint: imgQc.replanHint,
                    generationStrategy: current.generationStrategy,
                  })
                  emit({
                    status: 'replanning',
                    imagePrompt: replanned.nextImagePrompt,
                    videoPrompt: replanned.nextVideoPrompt,
                    resultingAssets: { ...current.resultingAssets, generatedImagePath: null },
                  })
                  continue
                }
                this.safeUpdatePersistentQueue(queueItemId, 'failed', imgQc.issues.join('; '))
                return emit({ status: 'failed', qcResult: imgQc, errorMessage: imgQc.issues.join('; ') })
              }
              startFramePath = imgRes.outputImagePath
            } catch (err) {
              imgLease?.release({ ok: false, category: 'connection_failure', submittedToFlow: false })
              if (err instanceof FlowDispatchAbortedError) {
                const paused = this.governor.isRunPaused(queueRunKey)
                return emit({ status: paused ? 'paused' : 'cancelled' })
              }
              throw err
            }
          }
        }

        // Submissão do vídeo no Google Flow respeitando fila global
        emit({ status: 'awaiting_video_queue' })
        let videoLease: FlowDispatchLease | null = null
        try {
          videoLease = await this.governor.acquire({
            runId: queueRunKey,
            kind: 'video',
            priority: dispatchPriority,
            targetKey: buildExpansionTargetKey(runKey, 'video', `${current.expansionId}:r${round}`),
            projectLane: current.remoteFlowProjectId ?? runKey,
            label: `Expansão B-roll ${current.sceneId}`,
            signal: input.signal,
          })
          this.safeUpdatePersistentQueue(queueItemId, 'running', null)

          const target = await prepareSubmission()
          if (!target) {
            videoLease.release({ ok: false, submittedToFlow: false })
            return pauseForProject()
          }
          const submitRes = await this.providerAdapter.submitBrollVideo({
            request: current,
            ownerUserId: input.ownerUserId,
            ...target,
            initialFramePath: startFramePath,
            videoPrompt: current.videoPrompt,
            outputDir: input.outputDir,
            expectedFreeOnly: input.flowModalityPolicy === 'free_only',
          })

          videoLease.release({
            ok: submitRes.ok,
            category: submitRes.errorCategory ?? null,
            submittedToFlow: submitRes.submittedToFlow ?? submitRes.ok,
          })
          videoLease = null
          await saveSubmissionProject(target, submitRes)

          if (!submitRes.ok || !submitRes.remoteJobId) {
            pushAttempt({
              stage: 'video',
              strategy: current.generationStrategy,
              promptFingerprint: promptFingerprint(current.videoPrompt),
              remoteJobId: submitRes.remoteJobId ?? null,
              remoteMediaId: null,
              outcome: 'provider_error',
              failureKind: submitRes.retryable ? 'provider_transient' : 'policy_or_fatal',
              errorCode: submitRes.errorCode ?? 'FLOW_VIDEO_SUBMIT_FAILED',
              note: submitRes.errorMessage ?? 'Falha ao submeter vídeo no Flow.',
            })
            if (!submitRes.retryable || round >= current.maxAttempts) {
              this.safeUpdatePersistentQueue(queueItemId, 'failed', submitRes.errorMessage ?? null)
              return emit({
                status:
                  submitRes.errorCode === 'FLOW_MODALITY_UNAVAILABLE' ||
                  submitRes.errorCode === 'FLOW_PAID_FALLBACK_BLOCKED'
                    ? 'blocked_policy'
                    : 'failed',
                errorMessage: submitRes.errorMessage ?? 'Falha ao submeter vídeo no Flow.',
              })
            }
            continue
          }

          // Confirmação REAL do provedor Flow -> agora sim entra em `generating_video`!
          const resolvedProjectId = current.remoteFlowProjectId ?? submitRes.remoteFlowProjectId ?? null
          if (resolvedProjectId) {
            this.safeUpsertBinding({
              runId: runKey,
              ownerUserId: input.ownerUserId,
              projectId: current.productionId,
              flowProjectId: resolvedProjectId,
              flowProjectUrl: buildFlowProjectUrl(resolvedProjectId),
              appendJobId: submitRes.remoteJobId,
              event: `expansion_video_submitted:${current.sceneId}`,
            })
          }
          emit({
            status: 'generating_video',
            remoteVideoJobId: submitRes.remoteJobId,
            providerAcceptedAt: submitRes.acceptedAt ?? new Date().toISOString(),
            remoteFlowProjectId: resolvedProjectId,
            remoteFlowProjectUrl: buildFlowProjectUrl(resolvedProjectId),
          })
          pushAttempt({
            stage: 'video',
            strategy: current.generationStrategy,
            promptFingerprint: promptFingerprint(current.videoPrompt),
            remoteJobId: submitRes.remoteJobId,
            remoteMediaId: null,
            outcome: 'submitted',
            failureKind: 'none',
            errorCode: null,
            note: `Aceito pelo Google Flow (${submitRes.remoteJobId}) usando ${current.selectedModel} [${current.generationStrategy}].`,
          })
        } catch (err) {
          videoLease?.release({ ok: false, category: 'connection_failure', submittedToFlow: false })
          if (err instanceof FlowDispatchAbortedError) {
            const paused = this.governor.isRunPaused(queueRunKey)
            this.safeUpdatePersistentQueue(queueItemId, paused ? 'paused' : 'cancelled', null)
            return emit({ status: paused ? 'paused' : 'cancelled' })
          }
          throw err
        }

        // Acompanhar e baixar resultado do job recém-submetido
        const polled = await this.recoverOrPollExistingVideoJob({
          request: current,
          ownerUserId: input.ownerUserId,
          flowProjectTitle: input.flowProjectTitle,
          outputDir: input.outputDir,
          signal: input.signal,
          onUpdate: (next) => {
            current = next
            input.onUpdate(current)
          },
        })
        if (polled.aborted) {
          const paused = this.governor.isRunPaused(queueRunKey)
          return emit({ status: paused ? 'paused' : 'cancelled' })
        }
        if (!polled.localPath) {
          if (!polled.canSafelyResubmit || round >= current.maxAttempts) {
            this.safeUpdatePersistentQueue(queueItemId, 'failed', polled.note)
            return emit({
              status: polled.stillRunning ? 'generating_video' : 'failed',
              errorMessage: polled.note,
            })
          }
          emit({ remoteVideoJobId: null, providerAcceptedAt: null })
          continue
        }
        downloadedVideoPath = polled.localPath
      }

      // 3. Controle de Qualidade do vídeo baixado (Seção 17: reavalia mesma mídia em erro técnico!)
      emit({ status: 'inspecting_qc' })
      const qc = await this.inspectWithTechnicalErrorRecovery({
        mediaPath: downloadedVideoPath,
        kind: 'video',
        request: current,
      })

      if (qc.state === 'approved') {
        pushAttempt({
          stage: 'qc',
          strategy: current.generationStrategy,
          promptFingerprint: promptFingerprint(current.videoPrompt),
          remoteJobId: current.remoteVideoJobId,
          remoteMediaId: current.remoteMediaId,
          outcome: 'completed',
          failureKind: 'none',
          errorCode: null,
          note: `QC aprovado (${qc.inspectorEngine}, dur=${qc.technicalChecks.durationSec?.toFixed(2) ?? '?'}s).`,
        })
        this.safeUpdatePersistentQueue(queueItemId, 'completed', null)
        return emit({
          status: 'approved',
          qcResult: qc,
          resultingAssets: {
            ...current.resultingAssets,
            videoPath: downloadedVideoPath,
            actualDurationSec: qc.technicalChecks.durationSec,
            width: qc.technicalChecks.width,
            height: qc.technicalChecks.height,
            fps: qc.technicalChecks.fps,
          },
          errorMessage: null,
        })
      }

      // Se o avaliador teve erro técnico mesmo após reavaliações sobre a mesma mídia, NÃO regenera pago!
      if (qc.state === 'evaluator_technical_error' || qc.state === 'inconclusive') {
        pushAttempt({
          stage: 'qc',
          strategy: current.generationStrategy,
          promptFingerprint: promptFingerprint(current.videoPrompt),
          remoteJobId: current.remoteVideoJobId,
          remoteMediaId: current.remoteMediaId,
          outcome: 'technical_error',
          failureKind: 'evaluator_technical_error',
          errorCode: 'QC_EVALUATOR_TECHNICAL_ERROR',
          note: qc.evaluatorErrorMessage ?? 'Avaliador técnico inconclusivo — regeneração paga evitada sobre mídia já baixada.',
        })
        this.safeUpdatePersistentQueue(queueItemId, 'waiting_retry', qc.evaluatorErrorMessage)
        return emit({
          status: 'paused',
          qcResult: qc,
          resultingAssets: { ...current.resultingAssets, videoPath: downloadedVideoPath },
          errorMessage: qc.evaluatorErrorMessage ?? 'Falha técnica do avaliador QC (mídia preservada para reavaliação).',
        })
      }

      // Reprovação artística real -> replanejar com estratégia/prompt diferentes (jamais repetir idêntico!)
      pushAttempt({
        stage: 'qc',
        strategy: current.generationStrategy,
        promptFingerprint: promptFingerprint(current.videoPrompt),
        remoteJobId: current.remoteVideoJobId,
        remoteMediaId: current.remoteMediaId,
        outcome: 'qc_rejected',
        failureKind: 'artistic_rejection',
        errorCode: 'ARTISTIC_QC_REJECTED',
        note: qc.issues.join('; ') || 'Vídeo reprovado artisticamente no QC.',
      })

      if (round < current.maxAttempts) {
        const replan = buildIntelligentReplanPrompt({
          previousVideoPrompt: current.videoPrompt,
          previousImagePrompt: current.imagePrompt,
          attemptNumber: round,
          qcIssues: qc.issues,
          replanHint: qc.replanHint,
          generationStrategy: current.generationStrategy,
        })
        emit({
          status: 'replanning',
          qcResult: qc,
          videoPrompt: replan.nextVideoPrompt,
          imagePrompt: replan.nextImagePrompt,
          remoteVideoJobId: null,
          providerAcceptedAt: null,
          resultingAssets: {
            ...current.resultingAssets,
            videoPath: null,
          },
          errorMessage: replan.strategyAdjustmentNote,
        })
        continue
      }

      this.safeUpdatePersistentQueue(queueItemId, 'failed', qc.issues.join('; '))
      return emit({
        status: 'failed',
        qcResult: qc,
        errorMessage: qc.issues.join('; ') || 'Reprovado no QC após esgotar tentativas.',
      })
    }

    return current
  }

  private async inspectWithTechnicalErrorRecovery(input: {
    mediaPath: string
    kind: 'image' | 'video'
    request: CinematicBrollExpansionRequestRecord
  }): Promise<CinematicExpansionQcResult> {
    const maxTechRetries = 3
    let lastResult: CinematicExpansionQcResult | null = null
    for (let attempt = 0; attempt < maxTechRetries; attempt += 1) {
      lastResult = await this.inspectGeneratedMediaWithFiveStateQc({
        mediaPath: input.mediaPath,
        kind: input.kind,
        request: input.request,
        previousEvalAttempts: attempt,
      })
      if (lastResult.state !== 'evaluator_technical_error') {
        return lastResult
      }
      logger.warn('creative_expansion.qc_evaluator_technical_error_retry_same_media', {
        expansionId: input.request.expansionId,
        attempt: attempt + 1,
        error: lastResult.evaluatorErrorMessage,
      })
    }
    return lastResult!
  }

  /**
   * Tentativa única não-bloqueante de recuperação de um job remoto já submetido (`remoteVideoJobId`)
   * durante sincronização manual/automática (jamais submete nova geração duplicada).
   */
  async tryRecoverExistingRemoteVideoJobOnce(input: {
    request: CinematicBrollExpansionRequestRecord
    ownerUserId: string
    flowProjectTitle?: string | null
    outputDir: string
    onUpdate: (next: CinematicBrollExpansionRequestRecord) => void
  }): Promise<CinematicBrollExpansionRequestRecord> {
    let current = { ...input.request }
    const remoteJobId = current.remoteVideoJobId
    if (!remoteJobId || (current.resultingAssets.videoPath && fs.existsSync(current.resultingAssets.videoPath))) {
      return current
    }
    const emit = (patch: Partial<CinematicBrollExpansionRequestRecord>) => {
      current = { ...current, ...patch, updatedAt: new Date().toISOString() }
      input.onUpdate(current)
      return current
    }

    const polled = await this.pollRemoteJobStatus(remoteJobId)
    let job: FlowProviderJobResult | null = polled.ok ? polled.job : null
    const flowProjectId = await this.flowProjectFromJob(input, job)
    if (flowProjectId && !current.remoteFlowProjectId) {
      emit({ remoteFlowProjectId: flowProjectId, remoteFlowProjectUrl: buildFlowProjectUrl(flowProjectId) })
    }

    if (job && (job.status === 'queued' || job.status === 'running')) {
      return emit({
        status: 'generating_video',
        errorMessage: null,
      })
    }

    let recoveredMediaId: string | null = current.remoteMediaId
    if (!job || job.status !== 'completed') {
      const inspection = current.remoteFlowProjectId
        ? await this.providerAdapter.inspectRemoteFlowProject(current.remoteFlowProjectId).catch(() => null)
        : null
      const cls = classifyRemoteFlowJobFromProjectInspection({
        expectedKind: 'video',
        providerJobId: remoteJobId,
        submittedAtIso: current.providerAcceptedAt,
        isLowerPriority: /lower\s*priority/i.test(current.selectedModel),
        remoteJob: job,
        flowPilotNotFound: !polled.ok && polled.notFound,
        flowProjectId: current.remoteFlowProjectId,
        scenePrompt: current.videoPrompt,
        claimedMediaIds: new Set<string>(),
        inspection,
      })
      if (cls.state === 'completed' && cls.matchedMediaId) {
        recoveredMediaId = cls.matchedMediaId
        job = job ?? {
          externalJobId: remoteJobId,
          status: 'completed',
          assets: [],
        }
      } else if (cls.state === 'processing') {
        return emit({
          status: 'generating_video',
          errorMessage: null,
        })
      } else {
        return current
      }
    }

    // Job concluído confirmado! Baixa e executa QC sem jamais duplicar geração.
    emit({ status: 'downloading', errorMessage: null })
    const dl = await this.providerAdapter.downloadCompletedVideo({
      request: current,
      remoteJob: job!,
      remoteMediaId: recoveredMediaId,
      flowProjectId: current.remoteFlowProjectId,
      outputDir: input.outputDir,
    })
    if (!dl.ok || !dl.localPath) {
      return emit({
        status: 'failed',
        errorMessage: `Download interrompido para job já concluído ${remoteJobId} (${dl.errorMessage ?? dl.errorCode}): preservado para recuperação sem duplicar geração.`,
      })
    }

    emit({
      status: 'inspecting_qc',
      remoteMediaId: dl.remoteMediaId ?? recoveredMediaId,
      resultingAssets: {
        ...current.resultingAssets,
        videoPath: dl.localPath,
        sha256: dl.sha256 ?? null,
      },
    })

    const qc = await this.inspectWithTechnicalErrorRecovery({
      mediaPath: dl.localPath,
      kind: 'video',
      request: current,
    })
    if (qc.state === 'approved') {
      return emit({
        status: 'approved',
        qcResult: qc,
        resultingAssets: {
          ...current.resultingAssets,
          videoPath: dl.localPath,
          sha256: dl.sha256 ?? current.resultingAssets.sha256,
          actualDurationSec: qc.technicalChecks.durationSec,
          width: qc.technicalChecks.width,
          height: qc.technicalChecks.height,
          fps: qc.technicalChecks.fps,
        },
        errorMessage: null,
      })
    }

    return emit({
      status: qc.state === 'evaluator_technical_error' || qc.state === 'inconclusive' ? 'paused' : 'failed',
      qcResult: qc,
      errorMessage: qc.issues.join('; ') || qc.evaluatorErrorMessage || 'Reprovado no QC.',
    })
  }

  private async pollRemoteJobStatus(remoteJobId: string): Promise<
    | { ok: true; job: FlowProviderJobResult }
    | { ok: false; notFound: boolean; transient: boolean; errorCode?: string; errorMessage?: string }
  > {
    if (typeof this.providerAdapter.pollRemoteJobDetailed === 'function') {
      try {
        return await this.providerAdapter.pollRemoteJobDetailed(remoteJobId)
      } catch (err) {
        return {
          ok: false,
          notFound: false,
          transient: true,
          errorCode: 'FLOW_POLL_TRANSPORT_ERROR',
          errorMessage: err instanceof Error ? err.message : String(err),
        }
      }
    }
    try {
      const job = await this.providerAdapter.getRemoteJob(remoteJobId)
      if (job) return { ok: true, job }
      return { ok: false, notFound: true, transient: false, errorCode: 'FLOW_JOB_NOT_FOUND' }
    } catch (err) {
      return {
        ok: false,
        notFound: false,
        transient: true,
        errorCode: 'FLOW_POLL_TRANSPORT_ERROR',
        errorMessage: err instanceof Error ? err.message : String(err),
      }
    }
  }

  private async recoverOrPollExistingVideoJob(input: {
    request: CinematicBrollExpansionRequestRecord
    ownerUserId: string
    flowProjectTitle?: string | null
    outputDir: string
    signal?: { readonly aborted: boolean }
    onUpdate: (next: CinematicBrollExpansionRequestRecord) => void
  }): Promise<{
    localPath: string | null
    stillRunning: boolean
    canSafelyResubmit: boolean
    aborted: boolean
    note: string
  }> {
    let current = input.request
    const remoteJobId = current.remoteVideoJobId
    if (!remoteJobId) {
      return { localPath: null, stillRunning: false, canSafelyResubmit: true, aborted: false, note: 'Sem job remoto prévio.' }
    }

    const update = (patch: Partial<CinematicBrollExpansionRequestRecord>) => {
      current = { ...current, ...patch, updatedAt: new Date().toISOString() }
      input.onUpdate(current)
      return current
    }

    let finalJob: FlowProviderJobResult | null = null
    let lastKnownJob: FlowProviderJobResult | null = null
    let confirmedNotFound = false
    let consecutiveTransientErrors = 0

    for (let cycle = 0; cycle < this.maxPollCycles; cycle += 1) {
      if (input.signal?.aborted || this.governor.isRunPaused(buildExpansionQueueRunKey(current))) {
        return { localPath: null, stillRunning: true, canSafelyResubmit: false, aborted: true, note: 'Acompanhamento pausado/cancelado.' }
      }

      const pollOutcome = await this.pollRemoteJobStatus(remoteJobId)
      if (pollOutcome.ok) {
        consecutiveTransientErrors = 0
        finalJob = pollOutcome.job
        lastKnownJob = pollOutcome.job
        const flowProjectId = await this.flowProjectFromJob({ ...input, request: current }, finalJob)
        if (flowProjectId && !current.remoteFlowProjectId) {
          update({ remoteFlowProjectId: flowProjectId, remoteFlowProjectUrl: buildFlowProjectUrl(flowProjectId) })
        }
        if (finalJob.status === 'completed' || finalJob.status === 'failed' || finalJob.status === 'cancelled') {
          break
        }
      } else if (pollOutcome.notFound) {
        confirmedNotFound = true
        finalJob = null
        break
      } else {
        // Falha/timeout transitório do HTTP FlowPilot (ex.: fila ocupada) NUNCA abandona um job ativo no 1º timeout!
        consecutiveTransientErrors += 1
        logger.warn('creative_expansion.remote_poll_transient_error', {
          expansionId: current.expansionId,
          sceneId: current.sceneId,
          remoteJobId,
          attempt: consecutiveTransientErrors,
          maxAttempts: this.maxConsecutiveTransientPollErrors,
          errorCode: pollOutcome.errorCode,
          error: pollOutcome.errorMessage,
        })
        if (consecutiveTransientErrors >= this.maxConsecutiveTransientPollErrors) {
          finalJob = lastKnownJob
          break
        }
        if (cycle < this.maxPollCycles - 1 && this.pollIntervalMs > 0) {
          const backoffMs = Math.min(15_000, this.pollIntervalMs * Math.min(4, consecutiveTransientErrors + 1))
          await new Promise((r) => setTimeout(r, backoffMs))
        }
        continue
      }

      if (cycle < this.maxPollCycles - 1 && this.pollIntervalMs > 0) {
        await new Promise((r) => setTimeout(r, this.pollIntervalMs))
      }
    }

    // Reconciliação baseada em evidência se job sumiu ou deu timeout (jamais duplica geração sem prova!)
    let recoveredMediaId: string | null = current.remoteMediaId
    if (!finalJob || finalJob.status !== 'completed') {
      const inspection = current.remoteFlowProjectId
        ? await this.providerAdapter.inspectRemoteFlowProject(current.remoteFlowProjectId).catch(() => null)
        : null
      const cls = classifyRemoteFlowJobFromProjectInspection({
        expectedKind: 'video',
        providerJobId: remoteJobId,
        submittedAtIso: current.providerAcceptedAt,
        isLowerPriority: /lower\s*priority/i.test(current.selectedModel),
        remoteJob: finalJob,
        flowPilotNotFound: confirmedNotFound,
        flowProjectId: current.remoteFlowProjectId,
        scenePrompt: current.videoPrompt,
        claimedMediaIds: new Set<string>(),
        inspection,
      })

      if (cls.state === 'completed' && cls.matchedMediaId) {
        recoveredMediaId = cls.matchedMediaId
        finalJob = finalJob ?? {
          externalJobId: remoteJobId,
          status: 'completed',
          assets: [],
        }
      } else if (cls.state === 'processing') {
        return {
          localPath: null,
          stillRunning: true,
          canSafelyResubmit: false,
          aborted: false,
          note: cls.summary,
        }
      } else if (cls.state === 'definitively_failed' || cls.state === 'not_found') {
        return {
          localPath: null,
          stillRunning: false,
          canSafelyResubmit: cls.canSafelyResubmit,
          aborted: false,
          note: cls.summary,
        }
      } else {
        // indeterminate -> fail-closed sem duplicação!
        return {
          localPath: null,
          stillRunning: false,
          canSafelyResubmit: false,
          aborted: false,
          note: cls.summary,
        }
      }
    }

    // Download recuperável (até 3 tentativas no mesmo job remoto sem re-enfileirar geração!)
    update({ status: 'downloading' })
    for (let dlTry = 1; dlTry <= 3; dlTry += 1) {
      const dl = await this.providerAdapter.downloadCompletedVideo({
        request: current,
        remoteJob: finalJob!,
        remoteMediaId: recoveredMediaId,
        flowProjectId: current.remoteFlowProjectId,
        outputDir: input.outputDir,
      })
      if (dl.ok && dl.localPath) {
        update({
          remoteMediaId: dl.remoteMediaId ?? recoveredMediaId,
          resultingAssets: {
            ...current.resultingAssets,
            videoPath: dl.localPath,
            sha256: dl.sha256 ?? null,
          },
        })
        if (current.remoteFlowProjectId && (dl.remoteMediaId || recoveredMediaId)) {
          this.safeUpsertBinding({
            runId: current.runId ?? current.productionId,
            ownerUserId: input.ownerUserId,
            projectId: current.productionId,
            flowProjectId: current.remoteFlowProjectId,
            appendMediaId: dl.remoteMediaId ?? recoveredMediaId,
            event: `expansion_video_downloaded:${current.sceneId}`,
          })
        }
        return {
          localPath: dl.localPath,
          stillRunning: false,
          canSafelyResubmit: false,
          aborted: false,
          note: `Vídeo baixado com sucesso (${path.basename(dl.localPath)}).`,
        }
      }
      if (!dl.retryable || dlTry === 3) {
        return {
          localPath: null,
          stillRunning: false,
          // Importante: falha de download sobre job já concluído NUNCA autoriza nova geração duplicada!
          canSafelyResubmit: false,
          aborted: false,
          note: `Download interrompido para job já concluído ${remoteJobId} (${dl.errorMessage ?? dl.errorCode}): preservado para recuperação sem duplicar geração.`,
        }
      }
    }

    return { localPath: null, stillRunning: false, canSafelyResubmit: false, aborted: false, note: 'Download não concluído.' }
  }

  private async flowProjectFromJob(
    input: Pick<ExecuteExpansionRequestInput, 'request' | 'ownerUserId' | 'flowProjectTitle' | 'signal'>,
    job: FlowProviderJobResult | null,
  ): Promise<string | null> {
    const currentProjectId = input.request.remoteFlowProjectId
    if (!job) return currentProjectId
    const reportedId = job.flowProjectId?.trim() || job.resolvedFlowProjectId?.trim()
    if (currentProjectId) {
      if (reportedId && reportedId.toLowerCase() !== currentProjectId.toLowerCase()) {
        throw new Error('O job retornou um projeto do Google Flow diferente do projeto vinculado à cena.')
      }
      return currentProjectId
    }

    const runKey = input.request.runId?.trim() || input.request.productionId
    if (reportedId) {
      return this.saveExpansionProjectCreation(input, runKey, {
        ok: true, remoteJobId: job.externalJobId, remoteFlowProjectId: reportedId,
      }, input.flowProjectTitle)
    }
    if (job.status === 'queued' || job.status === 'running') return null

    const target = await this.prepareExpansionProject(input, runKey, false)
    return target?.flowProjectId ?? null
  }

  private async prepareExpansionProject(
    input: Pick<ExecuteExpansionRequestInput, 'request' | 'ownerUserId' | 'flowProjectTitle' | 'signal'>,
    runKey: string,
    allowCreate = true,
  ): Promise<ExpansionFlowProjectTarget | null> {
    const binding = persistentProductionQueueStore.getFlowProjectBinding(runKey)
    if (binding?.flowProjectId) return { flowProjectId: binding.flowProjectId }
    const title = binding?.flowProjectTitle?.trim() || input.flowProjectTitle?.trim()
    if (!title || input.signal?.aborted) return null

    const creationJobId = binding?.modelConfig.expansionProjectCreationPending ? binding.jobIds.at(-1) : null
    if (creationJobId) {
      const status = await this.pollRemoteJobStatus(creationJobId)
      const reportedId = status.ok && (status.job.flowProjectId?.trim() || status.job.resolvedFlowProjectId?.trim())
      if (reportedId) {
        const flowProjectId = await this.saveExpansionProjectCreation(input, runKey, {
          ok: true, remoteJobId: creationJobId, remoteFlowProjectId: reportedId,
        }, title)
        return flowProjectId ? { flowProjectId } : null
      }
    }

    let projects: Awaited<ReturnType<FlowExpansionProviderAdapter['listFlowProjects']>>
    try {
      projects = await this.providerAdapter.listFlowProjects({ requireFresh: true })
    } catch (error) {
      logger.warn('creative_expansion.flow_project_list_unavailable', { runKey, error: String(error) })
      return null
    }
    const expectedTitle = normalizeTitle(title)
    const candidate = projects.find((project) => project.id && normalizeTitle(project.title) === expectedTitle &&
      !persistentProductionQueueStore.findOtherRunBoundToFlowProject(project.id, runKey))
    if (candidate) {
      const flowProjectId = await this.saveExpansionProjectCreation(input, runKey, {
        ok: true, remoteFlowProjectId: candidate.id,
      }, candidate.title)
      return flowProjectId ? { flowProjectId } : null
    }

    if (!allowCreate || input.signal?.aborted) return null
    let markedPending = false
    return withSerializedDbMutation(() => {
      const latest = persistentProductionQueueStore.getFlowProjectBinding(runKey)
      if (latest?.flowProjectId) return { flowProjectId: latest.flowProjectId }
      if (latest?.modelConfig.expansionProjectCreationPending || input.signal?.aborted) return null
      // Persiste a criação pendente antes de enviar o primeiro job, inclusive para retomadas após reiniciar.
      persistentProductionQueueStore.upsertFlowProjectBinding({
        runId: runKey,
        ownerUserId: input.ownerUserId,
        projectId: input.request.productionId,
        flowProjectTitle: title,
        modelConfig: { expansionProjectCreationPending: true },
      })
      markedPending = true
      return { flowProjectId: null, flowNewProjectTitle: title }
    }, {
      flush: 'required',
      onFlushFailed: () => {
        if (!markedPending) return
        persistentProductionQueueStore.upsertFlowProjectBinding({
          runId: runKey,
          ownerUserId: input.ownerUserId,
          projectId: input.request.productionId,
          modelConfig: { expansionProjectCreationPending: false },
        })
      },
    })
  }

  private saveExpansionProjectCreation(
    input: Pick<ExecuteExpansionRequestInput, 'request' | 'ownerUserId'>,
    runKey: string,
    result: { ok: boolean; remoteJobId?: string | null; remoteFlowProjectId?: string | null; submittedToFlow?: boolean },
    title?: string | null,
  ): Promise<string | null> {
    return withSerializedDbMutation(() => {
      const binding = persistentProductionQueueStore.getFlowProjectBinding(runKey)
      const flowProjectId = result.remoteFlowProjectId?.trim() || null
      if (binding?.flowProjectId) {
        if (flowProjectId && flowProjectId.toLowerCase() !== binding.flowProjectId.toLowerCase()) {
          throw new Error('A produção já tem outro projeto do Google Flow vinculado.')
        }
        return binding.flowProjectId
      }
      if (flowProjectId && persistentProductionQueueStore.findOtherRunBoundToFlowProject(flowProjectId, runKey)) {
        throw new Error('O projeto do Google Flow retornado já está vinculado a outra produção.')
      }
      const pending = !flowProjectId && (result.ok || !!result.remoteJobId || result.submittedToFlow !== false)
      persistentProductionQueueStore.upsertFlowProjectBinding({
        runId: runKey,
        ownerUserId: input.ownerUserId,
        projectId: input.request.productionId,
        flowProjectId,
        flowProjectTitle: title,
        flowProjectUrl: buildFlowProjectUrl(flowProjectId),
        appendJobId: result.remoteJobId,
        modelConfig: { expansionProjectCreationPending: pending },
      })
      return flowProjectId
    }, { flush: 'immediate' })
  }

  private safeUpsertBinding(input: {
    runId: string
    ownerUserId: string
    projectId: string
    flowProjectId?: string | null
    flowProjectTitle?: string | null
    flowProjectUrl?: string | null
    accountId?: string | null
    appendJobId?: string | null
    appendMediaId?: string | null
    event: string
  }): void {
    try {
      persistentProductionQueueStore.upsertFlowProjectBinding({
        runId: input.runId,
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        flowProjectId: input.flowProjectId,
        flowProjectTitle: input.flowProjectTitle,
        flowProjectUrl: input.flowProjectUrl,
        accountId: input.accountId,
        appendJobId: input.appendJobId,
        appendMediaId: input.appendMediaId,
        historyEvent: { event: input.event },
      })
    } catch {
      /* ignora em testes unitários sem SQLite inicializado */
    }
  }

  private safeEnqueuePersistentQueue(input: {
    id: string
    queueKind: 'flow_image' | 'flow_video'
    ownerUserId: string
    projectId: string
    runId: string
    targetKey: string
    priority: number
    payload: Record<string, unknown>
  }): void {
    try {
      persistentProductionQueueStore.enqueueItem(input)
    } catch {
      /* ignora em testes sem SQLite inicializado */
    }
  }

  private safeUpdatePersistentQueue(
    id: string,
    status: 'running' | 'completed' | 'failed' | 'paused' | 'cancelled' | 'waiting_retry',
    lastError: string | null,
  ): void {
    try {
      persistentProductionQueueStore.updateItem(id, {
        status,
        lastError,
        ...(status === 'completed' || status === 'failed' || status === 'cancelled'
          ? { finishedAt: new Date().toISOString() }
          : {}),
      })
    } catch {
      /* ignora em testes sem SQLite inicializado */
    }
  }
}

export const defaultFlowExpansionQueueBridge = new FlowExpansionQueueBridge()
