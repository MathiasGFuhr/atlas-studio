import crypto from 'node:crypto'
import { applySingerIdentityLock, referenceNodeInvolvesSinger, type OfficialSingerIdentityTraits } from '../../../shared/aiStudio/singerIdentityLock'
import { defaultSingerIdentityTraitsService, type SingerIdentityTraitsService } from './singerIdentityTraits'
import fs from 'node:fs'
import path from 'node:path'
import type { AiStudioApproval, SentFlowReferenceAuditEntry } from '../../../shared/aiStudio/types'
import type { ToolResultEnvelope } from '../../../shared/aiStudio/contracts'
import {
  collectAllArtistImagePathKeys,
  validateArtistBindingForImageGeneration,
} from '../../../shared/aiStudio/artistIdentityContinuity'
import {
  DEFAULT_FLOW_IMAGE_MAX_INGREDIENTS,
  selectFlowIngredientsWithHierarchy,
  type SelectedFlowIngredient,
} from '../../../shared/aiStudio/flowIngredientHierarchy'
import {
  DEFAULT_AI_STUDIO_IMAGE_MODEL,
  resolveStrictRequestedImageModel,
} from '../../../shared/aiStudio/flowImageModels'
import {
  checkReferenceGenerationReadiness,
  recordGeneratedReferenceInGraph,
  validateVisualDependencyGraph,
  type ReferenceSourceProvenance,
  type VisualReferenceNodeKind,
} from '../../../shared/aiStudio/visualDependencyEngine'
import { syncPermanentIdentityRootsInGraph } from './permanentIdentityGraphSync'
import type {
  FlowImageApprovalStatus,
  FlowImageRefType,
  FlowImageSourceOrigin,
  FlowPilotMediaItem,
  FlowPilotSelftestReport,
} from '../../../shared/flowVideo'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { projectRepository } from '../../repositories/projectRepository'
import { getUserDataPath } from '../../paths'
import {
  acquireFlowSessionLease,
  renewFlowSessionLease,
  inspectFlowSessionArbitration,
} from '../flow/flowSessionArbitrator'
import {
  DEFAULT_FLOWPILOT_HTTP_URL,
  FlowPilotHttpProvider,
  resolveFlowPilotToken,
  validateDownloadedMediaBuffer,
} from '../flow/video/FlowPilotHttpProvider'
import {
  FlowPilotServiceManager,
  resolveNodeRuntimeWithCompatHook,
  resolveSelectorCompatRegisterPath,
} from '../flow/video/FlowPilotServiceManager'
import {
  evaluateFlowPilotCompatibility,
  FLOWPILOT_COMPAT_HEADER_NAME,
  FLOWPILOT_COMPAT_HEADER_VALUE,
  type FlowPilotCompatRuntimeDiagnostics,
} from './flowPilotSelectorCompatHooks'
import {
  buildAntigravityCompatBrief,
  buildFlowCapabilityReport,
  classifyFlowSelftest,
  type FlowFailureClassification,
} from './flowCompat/flowCompatEngine'
import { getDefaultFlowCompatStore } from './flowCompat/flowCompatDefaultStore'
import type {
  FlowDownloadedAssetInfo,
  FlowProvider,
} from '../flow/video/FlowProvider'
import {
  AiStudioAsyncJobManager,
  defaultAiStudioAsyncJobManager,
} from './AiStudioAsyncJobManager'
import { withSerializedDbMutation } from './dbMutationSerializer'
import {
  FLOWPILOT_IDLE_DEFAULT_MAX_WAIT_MS,
  FLOWPILOT_IDLE_DEFAULT_POLL_MS,
  FLOWPILOT_QUEUED_HARD_CAP_MS,
  isFlowSelftestPassCached,
  markFlowSelftestPass,
  waitForFlowPilotIdle,
  isFlowPilotProvablyIdle,
  type FlowPilotJobListerLike,
} from '../flow/flowPilotIdleGate'
import {
  buildDefaultAiStudioProjectDir,
  ensureAiStudioProjectLayout,
  resolveSafeProjectPath,
  toProjectRelativePath,
  writeAtomicJsonArtifact,
} from './projectWorkspaceLayout'
import {
  extractBinaryImageDimensions,
  prepareAuditedReferenceTransport,
  type ReferenceTransportAuditRecord,
  type ReferenceTransportConfig,
} from './referenceTransportOptimizer'

export interface ExtractedImageDimensions {
  width: number | null
  height: number | null
  format: string
}

export function extractImageDimensions(buf: Buffer): ExtractedImageDimensions {
  return extractBinaryImageDimensions(buf)
}

function sha256File(filePath: string): { sha256: string; size: number } {
  const buf = fs.readFileSync(filePath)
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
  return { sha256, size: buf.length }
}

function inferFlowRefTypeForNode(nodeKind: string): FlowImageRefType {
  if (nodeKind.includes('singer')) return 'cantor'
  if (nodeKind.includes('band') || nodeKind.includes('musician')) return 'banda'
  if (nodeKind.includes('architecture') || nodeKind === 'stage_master_composition') return 'cenario'
  if (nodeKind.includes('narrative_character')) return 'personagem'
  if (nodeKind === 'vehicle_or_prop') return 'objeto'
  return 'outro'
}

function extFromMime(mimeType: string): string {
  const m = mimeType.toLowerCase()
  if (m.includes('jpeg') || m.includes('jpg')) return '.jpg'
  if (m.includes('webp')) return '.webp'
  return '.png'
}

export interface FlowReferenceGenerationDeps {
  /** Traços oficiais do cantor extraídos da CharacterSheet (testes injetam; padrão: visão + cache). */
  singerIdentityTraits?: Pick<SingerIdentityTraitsService, 'getTraits'>
  provider?: FlowProvider & {
    getHealth?: () => Promise<{
      ok: boolean
      version: string | null
      compatHeader?: string | null
      atlasCompat?: Partial<FlowPilotCompatRuntimeDiagnostics> | null
    }>
    runDoctor?: () => Promise<{
      chromeRunning: boolean
      connected: boolean
      signedIn: boolean
      profileDir?: string | null
      message: string
      acceptUploadRights?: boolean
    }>
    runSelftest?: () => Promise<FlowPilotSelftestReport>
    getCredits?: (readFlowBalance?: boolean) => Promise<{
      monthTotal?: number
      maxCreditsPerJob?: number
      monthlyCreditLimit?: number
      remaining?: number
      flowBalance?: { credits: number; readAt?: string } | null
    } | null>
    listFlowProjects?: () => Promise<Array<{ id: string; name?: string; title?: string }>>
    listProjectMedia?: (flowProjectId: string, limit?: number) => Promise<FlowPilotMediaItem[]>
    downloadExistingMedia?: (
      mediaId: string,
      flowProjectId: string | undefined,
      destPath: string,
      upscale?: 'original' | '1080p' | '4k',
    ) => Promise<FlowDownloadedAssetInfo>
    ensureSafeAcceptUploadRightsFalse?: (force?: boolean) => Promise<boolean>
  }
  serviceManager?: Pick<FlowPilotServiceManager, 'ensureStarted' | 'isHealthy'> & {
    stopService?: FlowPilotServiceManager['stopService']
  }
  asyncJobManager?: AiStudioAsyncJobManager
  httpUrl?: string
  pollIntervalMs?: number
  maxPollTimeoutMs?: number
  verifyDomSelectorsOnStart?: boolean
  /** Espera máxima pela sessão FlowPilot ociosa antes das verificações prévias (padrão 45 min). */
  flowPilotIdleMaxWaitMs?: number
  flowPilotIdlePollMs?: number
}

export interface ExecuteRealFlowReferenceInput {
  requestId: string
  ownerUserId: string
  projectId: string
  runId: string
  /** Opcional/legado: apenas para telemetria; a execução não depende mais de autorização financeira nem aplica tetos manuais. */
  approval?: AiStudioApproval | null
  referenceId: string
  prompt: string
  variants?: number
  aspectRatio?: '16:9' | '9:16' | '1:1'
  imageModel?: string
  flowProjectIdOverride?: string
  flowNewProjectTitle?: string
  uploadRightsConsented?: boolean
  fallbackCreditsPerImageIfUnquoted?: number
  transportConfig?: ReferenceTransportConfig
  verifyDomSelectors?: boolean
  /** Edição seletiva: usa a versão atual da própria referência como imagem-base (ex.: ref-01 v1 -> v2). */
  editExistingVersion?: boolean
  /** Quando `false`, envia somente a base de edição, sem ingredientes ancestrais. Padrão: `true`. */
  includeUpstreamIngredients?: boolean
  /** Motivo humano da revisão (registrado como `revision_requested` no histórico de decisões). */
  revisionReason?: string
  /** Interrompe com `PROVIDER_COST_NOT_IDENTIFIED` quando o provedor não cotar custo numérico antes da submissão (padrão: `true` — custo desconhecido ≠ 0). */
  requireProviderQuotedCost?: boolean
  /** Quando `true` (ou teto financeiro = 0), bloqueia se a modalidade deixar de ser gratuita (0 créditos) sem fallback para paga. */
  expectedFreeOnly?: boolean
  /** Teto adicional de créditos por job aplicado no FlowPilot (menor valor entre este e o saldo da autorização). */
  maxCreditsPerJob?: number
  /** Quando true, exige cadastro explícito em `artist_profiles` além dos nós permanentes do grafo. */
  requireArtistRegistryProfile?: boolean
  /** Teto explícito de ingredientes aceitos pelo Google Flow nesta chamada (padrão: 10 para imagens). */
  maxIngredients?: number
  /** Quando true, anexa recorte facial como reforço complementar além do CharacterSheet completo. */
  includeComplementaryFaceReinforcement?: boolean
  /** Referências já aprovadas anexadas como ingredientes extras (ex.: perspectivas irmãs). */
  additionalApprovedIngredientRefIds?: string[]
}

/**
 * Orquestra de ponta a ponta (100% automatizado, assíncrono e não-bloqueante) a geração real controlada
 * de referências visuais no Google Flow via FlowPilot:
 * 1. Inicialização automática do FlowPilot com hook ESM versionado (`selector-v5`), detecção de versão e compatibilidade DOM.
 * 2. Interrupção preventiva com diagnóstico claro e ZERO cliques/créditos caso Google Flow ou FlowPilot introduza incompatibilidade.
 * 3. Otimização auditada e assíncrona do transporte (`prepareAuditedReferenceTransport`), preservando o PNG soberano em qualidade máxima.
 * 4. Persistência independente de progresso/checkpoints em `AiStudioAsyncJobManager` (`ai_studio_async_jobs`) e serialização fina de escrita (`withSerializedDbMutation`) sem travar o Broker Central nem o modo manual.
 * 5. Recuperação automática de mídias na nuvem e reconciliação pós-reinicialização sem duplicidade de cobrança.
 */
export class FlowReferenceGenerationService {
  private readonly httpUrl: string
  private readonly usesCustomServiceManager: boolean
  private readonly flowPilotIdleMaxWaitMs: number
  private readonly flowPilotIdlePollMs: number
  private readonly usesCustomProvider: boolean
  private readonly serviceManager: Pick<FlowPilotServiceManager, 'ensureStarted' | 'isHealthy'> & {
    stopService?: FlowPilotServiceManager['stopService']
  }
  private readonly provider: NonNullable<FlowReferenceGenerationDeps['provider']>
  private readonly asyncJobManager: AiStudioAsyncJobManager
  private readonly pollIntervalMs: number
  private readonly maxPollTimeoutMs: number
  private readonly verifyDomSelectorsOnStart: boolean

  private readonly singerIdentityTraits?: Pick<SingerIdentityTraitsService, 'getTraits'>

  private async resolveSingerIdentityTraits(
    profile: Parameters<SingerIdentityTraitsService['getTraits']>[0],
  ): Promise<OfficialSingerIdentityTraits | null> {
    const svc = this.singerIdentityTraits ?? (process.env.VITEST ? null : defaultSingerIdentityTraitsService)
    if (!svc) return null
    return svc.getTraits(profile).catch(() => null)
  }

  constructor(deps: FlowReferenceGenerationDeps = {}) {
    this.singerIdentityTraits = deps.singerIdentityTraits
    this.httpUrl = (deps.httpUrl || DEFAULT_FLOWPILOT_HTTP_URL).trim()
    this.pollIntervalMs = deps.pollIntervalMs ?? 2_500
    this.maxPollTimeoutMs = deps.maxPollTimeoutMs ?? 240_000
    this.verifyDomSelectorsOnStart = deps.verifyDomSelectorsOnStart ?? true
    this.flowPilotIdleMaxWaitMs = deps.flowPilotIdleMaxWaitMs ?? FLOWPILOT_IDLE_DEFAULT_MAX_WAIT_MS
    this.flowPilotIdlePollMs = deps.flowPilotIdlePollMs ?? FLOWPILOT_IDLE_DEFAULT_POLL_MS
    this.usesCustomServiceManager = Boolean(deps.serviceManager)
    this.usesCustomProvider = Boolean(deps.provider)
    this.asyncJobManager = deps.asyncJobManager ?? defaultAiStudioAsyncJobManager
    this.serviceManager =
      deps.serviceManager ??
      new FlowPilotServiceManager({
        resolveNode: () => resolveNodeRuntimeWithCompatHook(),
      })
    this.provider =
      deps.provider ??
      new FlowPilotHttpProvider(() => ({
        httpUrl: this.httpUrl,
        timeoutMs: 45_000,
        isAllowedLocalFile: (candidatePath) => flowImagesRegistry.isKnownImagePath(candidatePath),
      }))
  }

  /**
   * Aguarda a sessão FlowPilot compartilhada ficar ociosa (sem jobs em execução/fila de QUALQUER produção ou perfil).
   * Não falha nem consome tentativas: ao exceder o limite, as verificações seguintes tratam o estado normalmente.
   */
  private async waitForFlowPilotSessionIdle(asyncJobId: string | null | undefined): Promise<void> {
    const listJobs = this.provider.listJobs?.bind(this.provider)
    if (!listJobs) return
    let lastRecordedMinute = -1
    await waitForFlowPilotIdle({
      provider: { listJobs: (filter) => listJobs(filter) },
      maxWaitMs: this.flowPilotIdleMaxWaitMs,
      pollMs: this.flowPilotIdlePollMs,
      onWaiting: async (info) => {
        const minute = Math.floor(info.waitedMs / 60_000)
        if (!asyncJobId || minute === lastRecordedMinute) return
        lastRecordedMinute = minute
        await this.asyncJobManager.recordCheckpoint({
          jobId: asyncJobId,
          status: 'running',
          checkpoint: 'waiting_flowpilot_session',
          progressPercent: 18,
          stageLabel: `Aguardando a sessão do Google Flow concluir outro job (${info.runningJobs} em execução, ${info.queuedJobs} na fila) — nenhuma tentativa consumida`,
        })
      },
    })
  }

  usesInjectedProvider(): boolean {
    return this.usesCustomProvider
  }

  getProvider(): NonNullable<FlowReferenceGenerationDeps['provider']> {
    return this.provider
  }

  private async hasSelectorCompatActive(): Promise<boolean> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 2_500)
    try {
      const base = this.httpUrl.replace(/\/+$/, '')
      const res = await fetch(`${base}/health`, { method: 'GET', signal: controller.signal })
      if (!res.ok) return false
      return res.headers.get(FLOWPILOT_COMPAT_HEADER_NAME) === getDefaultFlowCompatStore().getActiveRevision()
    } catch {
      return false
    } finally {
      clearTimeout(timer)
    }
  }

  async executeAuthorizedReferenceGeneration(
    input: ExecuteRealFlowReferenceInput,
  ): Promise<ToolResultEnvelope> {
    const startedAtMs = Date.now()
    const variants = Math.max(1, Math.min(4, Math.floor(input.variants ?? 1)))
    const aspectRatio = input.aspectRatio ?? '16:9'
    const refId = input.referenceId.trim()
    let prompt = input.prompt.trim()

    if (!prompt || prompt.length < 15) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: {
          code: 'INVALID_REFERENCE_PROMPT',
          message: `Prompt ausente ou muito curto para gerar a referência "${refId}".`,
        },
      }
    }

    let project = projectRepository.get(input.projectId)
    if (!project) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: {
          code: 'PROJECT_WORKSPACE_NOT_FOUND',
          message: 'Projeto musical não encontrado para persistir referências.',
        },
      }
    }
    if (!project.projectFolderPath?.trim()) {
      const autoRoot = buildDefaultAiStudioProjectDir(getUserDataPath(), project.id, project.name)
      ensureAiStudioProjectLayout(autoRoot)
      project = projectRepository.update(project.id, { projectFolderPath: autoRoot }) ?? {
        ...project,
        projectFolderPath: autoRoot,
      }
      aiStudioRepository.updateRunStatus(input.runId, { workspaceFolderPath: autoRoot })
    } else {
      ensureAiStudioProjectLayout(project.projectFolderPath)
    }
    const projectRootDir = path.resolve(project.projectFolderPath!)

    // Verificar se esta exata requisição já possui job submetido em estado 'reserved' ou 'uncertain_needs_reconciliation'
    const existingLedgerForRequest = aiStudioRepository.getCostLedgerByRequestId(input.requestId)
    const isReconcilingInFlightRequest = Boolean(
      existingLedgerForRequest &&
      existingLedgerForRequest.runId === input.runId &&
      existingLedgerForRequest.referenceId === refId &&
      (existingLedgerForRequest.status === 'reserved' ||
        existingLedgerForRequest.status === 'uncertain_needs_reconciliation') &&
      existingLedgerForRequest.providerJobId,
    )

    // 1. Garante âncora interna de telemetria financeira no ledger (sem tetos manuais de quantidade ou créditos)
    const ledgerAnchor =
      input.approval ??
      aiStudioRepository.ensureRunExecutionLedgerAnchor({
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        runId: input.runId,
      })

    // 2. Validar Motor de Dependências Visuais
    const graphRecord = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)
    if (!graphRecord) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: {
          code: 'DEPENDENCY_GRAPH_NOT_INITIALIZED',
          message:
            'O motor de dependências visuais ainda não foi inicializado para esta run. Execute init_visual_dependency_graph primeiro.',
        },
      }
    }

    const dagValidation = validateVisualDependencyGraph(graphRecord.graph)
    if (!dagValidation.valid) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: {
          code: 'DEPENDENCY_GRAPH_INVALID',
          message: dagValidation.issues.map((i) => i.message).join(' | '),
        },
        data: { issues: dagValidation.issues },
      }
    }

    // 2.2 Defesa em profundidade: bloquear contaminação cruzada de OUTRO artista já presente no grafo ANTES de sincronizar pranchas
    const selectedArtistProfilePre = project.channelId
      ? aiStudioRepository.getArtistProfileByChannel(project.channelId, input.ownerUserId)
      : null
    const allArtistProfilesPre = aiStudioRepository.listAllArtistProfiles(input.ownerUserId)
    const otherArtistProfilesPre = allArtistProfilesPre.filter(
      (p) => !project.channelId || p.channelId !== project.channelId,
    )
    const rawTargetNodePre = graphRecord.graph.nodes[refId]
    // Hierarquia de identidade: em toda referência que contém o cantor, a CharacterSheet oficial vem antes do
    // look, da roupa e da composição (traços extraídos da prancha oficial atual, nunca do texto legado do cadastro).
    if (rawTargetNodePre && referenceNodeInvolvesSinger(rawTargetNodePre.nodeKind)) {
      const traits = await this.resolveSingerIdentityTraits(selectedArtistProfilePre)
      prompt = applySingerIdentityLock(prompt, {
        stageName: selectedArtistProfilePre?.stageName || 'The singer',
        traits,
      })
    }
    if (rawTargetNodePre && otherArtistProfilesPre.length > 0) {
      const rawPathsPre = rawTargetNodePre.upstreamRefIds
        .map((uid) => graphRecord.graph.nodes[uid]?.currentLocalPath)
        .filter((p): p is string => Boolean(p?.trim()))
      const preContamCheck = validateArtistBindingForImageGeneration({
        selectedChannelId: project.channelId ?? null,
        selectedArtistProfile: selectedArtistProfilePre,
        otherArtistProfiles: otherArtistProfilesPre,
        targetKind: 'reference_image',
        targetNodeKind: rawTargetNodePre.nodeKind,
        requiresSingerIdentity: false,
        requiresBandIdentity: false,
        candidateIngredientPaths: rawPathsPre,
        promptText: prompt,
        fileExistsFn: (p) => fs.existsSync(p),
      })
      if (!preContamCheck.allowed) {
        return {
          status: 'conflict',
          requestId: input.requestId,
          error: {
            code: preContamCheck.errorCode ?? 'CROSS_ARTIST_REFERENCE_CONTAMINATION_BLOCKED',
            message: preContamCheck.message,
          },
          data: {
            missingReferences: preContamCheck.missingReferences,
            contaminatedPaths: preContamCheck.contaminatedPaths,
            channelId: project.channelId ?? null,
          },
        }
      }
    }

    // Sincronizar TODAS as raízes permanentes (CharacterSheet do cantor, CharacterSheets individuais dos músicos e BandSheet consolidada)
    const permSync = syncPermanentIdentityRootsInGraph(graphRecord.graph, selectedArtistProfilePre)
    if (permSync.changed) {
      await withSerializedDbMutation(() => {
        aiStudioRepository.saveVisualDependencyGraph({
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          runId: input.runId,
          graph: graphRecord.graph,
          flowProjectId: graphRecord.flowProjectId,
          flowProjectTitle: graphRecord.flowProjectTitle,
        })
      })
    }

    const readiness = checkReferenceGenerationReadiness(
      graphRecord.graph,
      refId,
      (localPath) => fs.existsSync(localPath),
      {
        editExistingVersion: input.editExistingVersion,
        includeUpstreamIngredients: input.includeUpstreamIngredients,
        additionalApprovedRefIds: input.additionalApprovedIngredientRefIds,
      },
    )
    if (!readiness.ready) {
      return {
        status: 'conflict',
        requestId: input.requestId,
        error: {
          code: readiness.errorCode ?? 'DEPENDENCY_NOT_READY',
          message: readiness.message,
        },
        data: {
          missingUpstreamRefIds: readiness.missingUpstreamRefIds,
        },
      }
    }

    // 2.4 Aplicar hierarquia obrigatória de ingredientes (CharacterSheet cantor/músico > BandSheet coletiva > novos looks > reforço)
    const targetNodeForBinding = graphRecord.graph.nodes[refId]!
    const selectedArtistProfile = project.channelId
      ? aiStudioRepository.getArtistProfileByChannel(project.channelId, input.ownerUserId)
      : null

    const ingredientSelection = selectFlowIngredientsWithHierarchy({
      targetKind: 'reference_image',
      targetRefId: refId,
      targetNodeKind: targetNodeForBinding.nodeKind,
      graph: graphRecord.graph,
      artistProfile: selectedArtistProfile,
      rawUpstreamSources: readiness.requiredIngredientSources,
      editExistingVersion: input.editExistingVersion,
      promptText: prompt,
      maxIngredients: input.maxIngredients ?? DEFAULT_FLOW_IMAGE_MAX_INGREDIENTS,
      includeComplementaryFaceReinforcement: input.includeComplementaryFaceReinforcement ?? false,
      fileExistsFn: (p) => fs.existsSync(p),
    })

    if (ingredientSelection.selected.length > 0 && input.uploadRightsConsented === false) {
      return {
        status: 'needs_approval',
        requestId: input.requestId,
        error: {
          code: 'UPLOAD_RIGHTS_CONSENT_REQUIRED',
          message: `A referência "${refId}" exige upload de ${ingredientSelection.selected.length} arquivo(s) de origem e requer consentimento explícito de direitos de upload.`,
        },
      }
    }

    // 2.5 Vinculação obrigatória ao cadastro do artista selecionado + proteção contra mistura de artistas (Seção 5)
    const requiresSingerIdentity =
      targetNodeForBinding.nodeKind === 'singer_wardrobe' ||
      targetNodeForBinding.nodeKind === 'singer_character_sheet'
    const requiresBandIdentity =
      targetNodeForBinding.nodeKind === 'musician_wardrobe' ||
      targetNodeForBinding.nodeKind === 'band_ensemble'
    const allArtistProfiles = aiStudioRepository.listAllArtistProfiles(input.ownerUserId)
    const otherArtistProfiles = allArtistProfiles.filter(
      (p) => !project.channelId || p.channelId !== project.channelId,
    )
    const candidateIngredientPaths = ingredientSelection.selected.map((s) => s.localPath)
    const hasGraphPermanentFileFallback =
      !selectedArtistProfile &&
      !input.requireArtistRegistryProfile &&
      ingredientSelection.selected.some(
        (s) =>
          (s.sourceNodeKind === 'permanent_singer_identity' ||
            s.sourceNodeKind === 'permanent_band_identity' ||
            input.editExistingVersion === true) &&
          fs.existsSync(s.localPath),
      )

    const artistBindingCheck = validateArtistBindingForImageGeneration({
      selectedChannelId: project.channelId ?? null,
      selectedArtistProfile,
      otherArtistProfiles,
      targetKind: 'reference_image',
      targetNodeKind: targetNodeForBinding.nodeKind,
      requiresSingerIdentity: requiresSingerIdentity && !hasGraphPermanentFileFallback,
      requiresBandIdentity: requiresBandIdentity && !hasGraphPermanentFileFallback,
      candidateIngredientPaths,
      promptText: prompt,
      fileExistsFn: (p) => fs.existsSync(p),
    })

    if (!artistBindingCheck.allowed) {
      return {
        status:
          artistBindingCheck.errorCode === 'CROSS_ARTIST_REFERENCE_CONTAMINATION_BLOCKED'
            ? 'conflict'
            : 'needs_approval',
        requestId: input.requestId,
        error: {
          code: artistBindingCheck.errorCode ?? 'MANDATORY_ARTIST_REFERENCE_MISSING',
          message: artistBindingCheck.message,
        },
        data: {
          missingReferences: artistBindingCheck.missingReferences,
          contaminatedPaths: artistBindingCheck.contaminatedPaths,
          channelId: project.channelId ?? null,
        },
      }
    }

    const selectedArtistOfficialKeys = selectedArtistProfile
      ? collectAllArtistImagePathKeys(selectedArtistProfile)
      : new Set<string>()

    // Criar ou retomar Job Assíncrono Persistente (Seção 7)
    let asyncJobId: string | null = null
    try {
      const createdJob = await this.asyncJobManager.createOrResumeJob({
        requestId: input.requestId,
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        runId: input.runId,
        toolName: 'flow_generate_image',
        targetRefId: refId,
        initialStageLabel: isReconcilingInFlightRequest
          ? `Reconciliando referência ${refId}`
          : `Preparando transporte e sessão para ${refId}`,
      })
      asyncJobId = createdJob.jobId
    } catch (cancelErr) {
      const msg = cancelErr instanceof Error ? cancelErr.message : String(cancelErr)
      if (msg.includes('RUN_NEW_TASKS_CANCELLED')) {
        return {
          status: 'conflict',
          requestId: input.requestId,
          error: {
            code: 'RUN_NEW_TASKS_CANCELLED',
            message: msg,
          },
        }
      }
      throw cancelErr
    }

    // Conferir integridade SHA-256 em disco e preparar transporte ASSÍNCRONO auditado (Seção 3)
    type VerifiedFlowIngredientItem = ReferenceSourceProvenance & {
      label: string
      fileName: string
      ingredientType: SelectedFlowIngredient['ingredientType']
      origin: SelectedFlowIngredient['origin']
      hierarchyPriority: number
      mandatoryOfficialIdentity: boolean
      selectionReason: string
      uploadTransportPath: string
      uploadTransportSha256: string
      uploadTransportBytes: number
      optimizedForCdp: boolean
      transportAudit: ReferenceTransportAuditRecord
    }
    const verifiedIngredients: VerifiedFlowIngredientItem[] = []
    const seenIngredientSha = new Set<string>()

    const targetNode = graphRecord.graph.nodes[refId]!
    for (const sel of ingredientSelection.selected) {
      const diskInfo = sha256File(sel.localPath)
      if (sel.expectedSha256 && diskInfo.sha256 !== sel.expectedSha256) {
        if (asyncJobId) {
          await this.asyncJobManager.failJob({
            jobId: asyncJobId,
            errorCode: 'UPSTREAM_SOURCE_HASH_MISMATCH',
            errorMessage: `Hash divergente em ${path.basename(sel.localPath)}`,
          })
        }
        return {
          status: 'conflict',
          requestId: input.requestId,
          error: {
            code: 'UPSTREAM_SOURCE_HASH_MISMATCH',
            message: `O arquivo de origem "${path.basename(sel.localPath)}" (${sel.refId}) foi modificado em disco (hash esperado ${sel.expectedSha256.slice(0, 12)}, atual ${diskInfo.sha256.slice(0, 12)}).`,
          },
        }
      }
      if (seenIngredientSha.has(diskInfo.sha256)) {
        continue
      }
      seenIngredientSha.add(diskInfo.sha256)

      const normalizedNodeKind: VisualReferenceNodeKind =
        sel.sourceNodeKind === 'official_artist_asset'
          ? sel.ingredientType.startsWith('singer_')
            ? 'permanent_singer_identity'
            : sel.ingredientType === 'official_instrument' || sel.ingredientType === 'official_microphone'
              ? 'vehicle_or_prop'
              : 'permanent_band_identity'
          : sel.sourceNodeKind

      const transportAudit = await prepareAuditedReferenceTransport({
        sourceRefId: sel.refId,
        sourceNodeKind: normalizedNodeKind,
        canonicalPath: sel.localPath,
        expectedCanonicalSha256: diskInfo.sha256,
        projectRootDir,
        transportConfig: input.transportConfig,
      })

      await withSerializedDbMutation(() => {
        const regItem = flowImagesRegistry.registerImage({
          projectId: input.projectId,
          localPath: sel.localPath,
          name: `${sel.refId} (v${sel.version})`,
          tagKey: null,
          type: inferFlowRefTypeForNode(normalizedNodeKind),
          origin: 'flow_tag',
          approvalStatus:
            sel.origin === 'user_official' ||
              normalizedNodeKind === 'permanent_singer_identity' ||
              normalizedNodeKind === 'permanent_band_identity'
              ? 'approved'
              : 'pending',
          reusable: true,
        })
        flowImagesRegistry.updateImageMeta(regItem.id, { uploadRightsConsented: true })
        if (transportAudit.dispatchedToProvider.filePath !== path.resolve(sel.localPath)) {
          const regTransport = flowImagesRegistry.registerImage({
            projectId: input.projectId,
            localPath: transportAudit.dispatchedToProvider.filePath,
            name: `${sel.refId} (v${sel.version} CDP transport)`,
            tagKey: null,
            type: inferFlowRefTypeForNode(normalizedNodeKind),
            origin: 'flow_tag',
            approvalStatus: 'pending',
            reusable: false,
          })
          flowImagesRegistry.updateImageMeta(regTransport.id, { uploadRightsConsented: true })
        }
      })

      verifiedIngredients.push({
        sourceRefId: sel.refId,
        sourceNodeKind: normalizedNodeKind,
        localPath: sel.localPath,
        sha256: diskInfo.sha256,
        version: sel.version,
        uploadRightsConsented: true,
        label: sel.label,
        fileName: sel.fileName,
        ingredientType: sel.ingredientType,
        origin: sel.origin,
        hierarchyPriority: sel.hierarchyPriority,
        mandatoryOfficialIdentity: sel.mandatoryOfficialIdentity,
        selectionReason: sel.selectionReason,
        uploadTransportPath: transportAudit.dispatchedToProvider.filePath,
        uploadTransportSha256: transportAudit.dispatchedToProvider.sha256,
        uploadTransportBytes: transportAudit.dispatchedToProvider.bytes,
        optimizedForCdp: transportAudit.dispatchedToProvider.usedDerivative,
        transportAudit,
      })
    }

    if (asyncJobId) {
      await this.asyncJobManager.recordCheckpoint({
        jobId: asyncJobId,
        status: 'running',
        checkpoint: 'dependencies_and_transport_verified',
        progressPercent: 15,
        stageLabel: `Dependências e transporte verificados (${verifiedIngredients.length} origem(ns))`,
      })
    }

    // 3. Arbitragem atômica da sessão Chrome (FlowPilot vs Extensão Chrome)
    const arbitrationBefore = inspectFlowSessionArbitration()
    let sessionLease: { leaseId: string; release: () => void }
    try {
      sessionLease = acquireFlowSessionLease('video_queue', 300_000)
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      if (asyncJobId) {
        await this.asyncJobManager.failJob({
          jobId: asyncJobId,
          errorCode: 'FLOW_CHROME_SESSION_BUSY',
          errorMessage: msg,
        })
      }
      return {
        status: 'conflict',
        requestId: input.requestId,
        error: {
          code: 'FLOW_CHROME_SESSION_BUSY',
          message: msg,
        },
      }
    }

    let sessionLeaseReleased = false
    let ledgerReserved = false

    try {
      const arbitrationDuring = inspectFlowSessionArbitration()

      // Interrupção segura PERSISTENTE: após incompatibilidade repetida, nenhuma nova geração toca no navegador
      // até que uma revisão validada seja ativada (ou um rollback seja registrado). Reconciliações seguem permitidas.
      const compatStore = getDefaultFlowCompatStore()
      const persistentBlock = isReconcilingInFlightRequest ? null : compatStore.isBlocked()
      if (persistentBlock) {
        const blockedMsg = `Integração com o Google Flow bloqueada por incompatibilidade persistente desde ${persistentBlock.since} (${persistentBlock.reason}). Valide e ative uma revisão corrigida (atlas-flow-compat-cli validate --activate) ou faça rollback. Nenhum clique incerto e nenhum crédito foram usados.`
        if (asyncJobId) {
          await this.asyncJobManager.failJob({
            jobId: asyncJobId,
            errorCode: 'FLOW_COMPAT_BLOCKED_PERSISTENT',
            errorMessage: blockedMsg,
          })
        }
        return {
          status: 'fatal_error',
          requestId: input.requestId,
          error: { code: 'FLOW_COMPAT_BLOCKED_PERSISTENT', message: blockedMsg },
          data: { blocked: persistentBlock, activeRevision: compatStore.getActiveRevision() },
        }
      }

      // 4. Garantir FlowPilot ativo com hook de compatibilidade versionado (`selector-v5`) sem intervenção manual
      let alreadyHealthy = await this.serviceManager.isHealthy(this.httpUrl, 5_000)
      if (
        alreadyHealthy &&
        !this.usesCustomServiceManager &&
        resolveSelectorCompatRegisterPath() &&
        !(await this.hasSelectorCompatActive()) &&
        this.serviceManager.stopService &&
        // Nunca derruba jobs de outra produção/perfil para trocar o hook de compatibilidade.
        (await isFlowPilotProvablyIdle(this.provider as unknown as FlowPilotJobListerLike))
      ) {
        const { token } = resolveFlowPilotToken()
        await this.serviceManager.stopService({ httpUrl: this.httpUrl, token }).catch(() => undefined)
        alreadyHealthy = await this.serviceManager.isHealthy(this.httpUrl, 1_500)
      }
      const ensureRes = alreadyHealthy
        ? { started: false, alreadyRunning: true, installDir: null, logPath: null }
        : await this.serviceManager.ensureStarted({
          httpUrl: this.httpUrl,
          timeoutMs: 60_000,
        })
      if (!ensureRes.started && !ensureRes.alreadyRunning) {
        const unavailMsg =
          ensureRes.error || 'Serviço FlowPilot local não respondeu em 127.0.0.1:47820.'
        if (asyncJobId) {
          await this.asyncJobManager.failJob({
            jobId: asyncJobId,
            errorCode: 'FLOWPILOT_SERVICE_UNAVAILABLE',
            errorMessage: unavailMsg,
          })
        }
        return {
          status: 'retryable_error',
          requestId: input.requestId,
          error: {
            code: 'FLOWPILOT_SERVICE_UNAVAILABLE',
            message: unavailMsg,
          },
        }
      }

      // 4.1 Verificação estrita de versão e compatibilidade dos seletores ANTES de qualquer clique incerto ou gasto (Seção 2)
      let healthReport: Awaited<ReturnType<NonNullable<typeof this.provider.getHealth>>> | null =
        null
      if (this.provider.getHealth) {
        healthReport = await this.provider.getHealth()
        const shouldRunSelftest =
          !isReconcilingInFlightRequest &&
          Boolean(this.provider.runSelftest) &&
          (input.verifyDomSelectors ?? this.verifyDomSelectorsOnStart)
        let selftestReport: FlowPilotSelftestReport | null = null
        // Selftest DOM com validade: não repete a cada imagem (P6). Chave = versão do FlowPilot + revisão ativa.
        const selftestCacheKey = `${healthReport.version ?? 'unknown'}|${compatStore.getActiveRevision() ?? 'none'}`
        const selftestCachedPass = isFlowSelftestPassCached(selftestCacheKey)
        if (shouldRunSelftest && this.provider.runSelftest && !selftestCachedPass) {
          for (let attempt = 1; attempt <= 3; attempt += 1) {
            // A sessão FlowPilot é única e compartilhada por todas as produções/perfis: aguarda o job em
            // andamento terminar em vez de falhar com FLOW_SESSION_BUSY (não consome tentativas de geração).
            await this.waitForFlowPilotSessionIdle(asyncJobId)
            try {
              selftestReport = await this.provider.runSelftest()
            } catch (stErr) {
              const stMsg = stErr instanceof Error ? stErr.message : String(stErr ?? '')
              if (
                /abort|timeout|timed?\s*out|excedeu\s+o\s+tempo\s+limite|fetch\s+failed|econnrefused|econnreset|socket|502|503|504/i.test(
                  stMsg,
                )
              ) {
                selftestReport = {
                  passed: false,
                  transientError: true,
                  checks: [],
                  message: `Falha temporária de comunicação durante verificação DOM (${stMsg || 'tempo limite'}).`,
                }
              } else {
                throw stErr
              }
            }
            if (selftestReport.busyWithRunningJob && attempt < 3) {
              // Outro job ocupou a sessão entre a espera e o selftest: volta a aguardar.
              continue
            }
            if (selftestReport.passed || selftestReport.busyWithRunningJob || !selftestReport.transientError) {
              if (selftestReport.passed) markFlowSelftestPass(selftestCacheKey)
              break
            }
            if (attempt < 3) {
              await new Promise((r) => setTimeout(r, 1_500 * attempt))
            }
          }
        }

        const activeRevision = compatStore.getActiveRevision()
        const compatCheck = evaluateFlowPilotCompatibility({
          flowPilotVersion: healthReport.version,
          compatHeaderValue: healthReport.compatHeader ?? null,
          expectedRevision: activeRevision,
          compatDiagnostics: healthReport.atlasCompat ?? null,
          selftestReport,
        })

        const isTransientOrBusyCompat =
          compatCheck.errorCode === 'FLOW_SESSION_BUSY' ||
          compatCheck.errorCode === 'FLOW_SELFTEST_TRANSIENT_ERROR'

        const selftestLike = selftestReport
          ? {
            passed: selftestReport.passed,
            checks: selftestReport.checks.map((c) => ({ name: c.name, passed: c.passed, detail: c.detail })),
          }
          : null
        const domClassification: FlowFailureClassification | null = selftestLike
          ? classifyFlowSelftest(selftestLike)
          : null
        if ((!compatCheck.compatible && !isTransientOrBusyCompat) || (selftestLike && !isTransientOrBusyCompat)) {
          compatStore.recordCheck({
            compatible: compatCheck.compatible,
            category: compatCheck.compatible
              ? 'none'
              : (domClassification && domClassification.category !== 'none'
                ? domClassification.category
                : 'selector_incompatibility'),
            failedChecks: domClassification?.failedChecks ?? compatCheck.details.unmatchedRules,
            revision: activeRevision,
          })
        }

        if (!compatCheck.compatible) {
          if (isTransientOrBusyCompat) {
            if (asyncJobId) {
              await this.asyncJobManager.failJob({
                jobId: asyncJobId,
                errorCode: compatCheck.errorCode!,
                errorMessage: compatCheck.message,
              })
            }
            return {
              status: 'retryable_error',
              requestId: input.requestId,
              error: {
                code: compatCheck.errorCode!,
                message: compatCheck.message,
              },
            }
          }
          let briefPath: string | null = null
          try {
            const dir = path.join(compatStore.getDir(), 'diagnostics')
            fs.mkdirSync(dir, { recursive: true })
            briefPath = path.join(dir, `brief-${new Date().toISOString().replace(/[:.]/g, '-')}.md`)
            fs.writeFileSync(
              briefPath,
              buildAntigravityCompatBrief({
                generatedAtIso: new Date().toISOString(),
                activeRevision,
                classification:
                  domClassification ?? {
                    category: 'selector_incompatibility',
                    failedChecks: compatCheck.details.unmatchedRules,
                    rationale: compatCheck.message,
                    needsDomDiagnostic: false,
                  },
                capabilityReport: buildFlowCapabilityReport(selftestLike, activeRevision),
                selftestChecks: selftestLike?.checks ?? [],
              }),
              'utf8',
            )
          } catch {
            briefPath = null
          }
          if (asyncJobId) {
            await this.asyncJobManager.failJob({
              jobId: asyncJobId,
              errorCode: compatCheck.errorCode ?? 'FLOWPILOT_INCOMPATIBILITY_DETECTED',
              errorMessage: compatCheck.message,
            })
          }
          return {
            status: 'fatal_error',
            requestId: input.requestId,
            error: {
              code: compatCheck.errorCode ?? 'FLOWPILOT_INCOMPATIBILITY_DETECTED',
              message: compatCheck.message,
            },
            data: {
              compatibility: compatCheck.details,
              classification: domClassification,
              capabilityReport: buildFlowCapabilityReport(selftestLike, activeRevision),
              antigravityBriefPath: briefPath,
              persistentlyBlocked: Boolean(compatStore.isBlocked()),
            },
          }
        }
      }

      if (this.provider.runDoctor) await this.waitForFlowPilotSessionIdle(asyncJobId)
      const doctor = this.provider.runDoctor
        ? await this.provider.runDoctor()
        : {
          chromeRunning: true,
          connected: true,
          signedIn: true,
          profileDir: null,
          message: 'OK',
          acceptUploadRights: false,
        }

      if (!doctor.connected || !doctor.signedIn) {
        const authMsg =
          doctor.message ||
          'Sessão do Google Flow não autenticada no perfil dedicado do FlowPilot.'
        if (asyncJobId) {
          await this.asyncJobManager.failJob({
            jobId: asyncJobId,
            errorCode: 'FLOW_SESSION_NOT_AUTHENTICATED',
            errorMessage: authMsg,
          })
        }
        return {
          status: 'auth_expired',
          requestId: input.requestId,
          error: {
            code: 'FLOW_SESSION_NOT_AUTHENTICATED',
            message: authMsg,
          },
          data: { doctor },
        }
      }

      if (asyncJobId) {
        await this.asyncJobManager.recordCheckpoint({
          jobId: asyncJobId,
          status: 'running',
          checkpoint: 'flowpilot_session_verified',
          progressPercent: 28,
          stageLabel: `FlowPilot conectado e compatível (${healthReport?.version ?? '0.1.x'})`,
        })
      }

      // 5. Consultar recursos/modelos e custo real apresentado pelo provedor + saldo real ANTES da execução
      let caps = await this.provider.capabilities({ forceRefresh: true, probeMode: 'full' })
      if ((caps.image.models?.length ?? 0) === 0) {
        caps = await this.provider.capabilities({ forceRefresh: true, probeMode: 'quick' })
      }
      // Se o provedor declarar um teto menor de ingredientes (ex.: 4 ou 3), aplica por relevância SEM descartar identidade oficial silenciosamente
      const providerMaxRefs =
        typeof caps.maxReferenceImages === 'number' && caps.maxReferenceImages > 0
          ? caps.maxReferenceImages
          : null
      if (providerMaxRefs != null && verifiedIngredients.length > providerMaxRefs) {
        const dropped = verifiedIngredients.splice(providerMaxRefs)
        for (const d of dropped) {
          if (d.mandatoryOfficialIdentity) {
            ingredientSelection.officialIdentityPreserved = false
          }
          ingredientSelection.deferredByLimit.push({
            refId: d.sourceRefId,
            label: d.label,
            fileName: d.fileName,
            ingredientType: d.ingredientType,
            origin: d.origin,
            originalPath: d.localPath,
            mandatoryOfficialIdentity: d.mandatoryOfficialIdentity,
            deferReason: `Limite do provedor Google Flow (${providerMaxRefs} ingredientes) aplicado mantendo identidades oficiais prioritárias.`,
          })
        }
        ingredientSelection.maxIngredientsApplied = providerMaxRefs
        ingredientSelection.warnings.push(
          `FLOW_PROVIDER_INGREDIENT_CAP_APPLIED: Limite de ${providerMaxRefs} ingredientes aplicado; ${dropped.length} item(ns) secundário(s) adiado(s) (${dropped.map((x) => x.fileName).join(', ')}).`,
        )
      }
      const creditsSnapshot = this.provider.getCredits ? await this.provider.getCredits(true) : caps.credits
      const priorFlowBalanceBefore =
        isReconcilingInFlightRequest &&
          typeof existingLedgerForRequest?.metadata?.flowBalanceBefore === 'number'
          ? existingLedgerForRequest.metadata.flowBalanceBefore
          : null
      const flowBalanceBefore =
        priorFlowBalanceBefore ?? creditsSnapshot?.flowBalance?.credits ?? null

      const liveDiscoveredImageModels =
        caps.image.discoveredModels && caps.image.discoveredModels.length > 0
          ? caps.image.discoveredModels
          : (caps.image.models ?? [])
      const explicitRequestedModel = input.imageModel?.trim() || ''
      const requireQuotedCost = input.requireProviderQuotedCost !== false
      const effectiveExpectedFreeOnly = Boolean(input.expectedFreeOnly)

      let chosenModelOption: (typeof liveDiscoveredImageModels)[number] | undefined
      if (explicitRequestedModel) {
        const strictRes = resolveStrictRequestedImageModel(
          explicitRequestedModel,
          liveDiscoveredImageModels,
          {
            requireConfirmedCost: requireQuotedCost && !isReconcilingInFlightRequest,
            expectedFreeOnly: effectiveExpectedFreeOnly && !isReconcilingInFlightRequest,
          },
        )
        if (!strictRes.ok) {
          if (asyncJobId) {
            await this.asyncJobManager.failJob({
              jobId: asyncJobId,
              errorCode: strictRes.code,
              errorMessage: strictRes.message,
            })
          }
          return {
            status: strictRes.code === 'FREE_MODALITY_BECAME_PAID' ? 'needs_approval' : 'fatal_error',
            requestId: input.requestId,
            error: {
              code: strictRes.code,
              message: strictRes.message,
            },
            data: {
              requestedModel: strictRes.requestedModel,
              availableImageModels: strictRes.availableModels,
              quotedCredits: strictRes.quotedCredits ?? null,
              noAutomaticFallbackApplied: true,
            },
          }
        }
        chosenModelOption = strictRes.model
      } else {
        chosenModelOption =
          liveDiscoveredImageModels.find(
            (m) => m.id.toLowerCase() === DEFAULT_AI_STUDIO_IMAGE_MODEL.toLowerCase(),
          ) ??
          liveDiscoveredImageModels.find((m) => /nano banana pro|nano banana 2\.1/i.test(m.id)) ??
          liveDiscoveredImageModels[0]
        if (!chosenModelOption) {
          const noModelMsg =
            'Nenhum modelo de imagem está disponível no Google Flow / FlowPilot no momento. Nenhuma geração foi enviada.'
          if (asyncJobId) {
            await this.asyncJobManager.failJob({
              jobId: asyncJobId,
              errorCode: 'FLOW_IMAGE_MODEL_UNAVAILABLE',
              errorMessage: noModelMsg,
            })
          }
          return {
            status: 'fatal_error',
            requestId: input.requestId,
            error: { code: 'FLOW_IMAGE_MODEL_UNAVAILABLE', message: noModelMsg },
          }
        }
      }
      const availableImageModels = liveDiscoveredImageModels

      let providerQuotedPerImage: number | null = null
      if (chosenModelOption && typeof chosenModelOption.credits === 'number') {
        providerQuotedPerImage = chosenModelOption.credits
      } else if (
        chosenModelOption &&
        chosenModelOption.credits &&
        typeof chosenModelOption.credits === 'object'
      ) {
        const vals = Object.values(chosenModelOption.credits).filter(
          (v): v is number => typeof v === 'number',
        )
        if (vals.length > 0) providerQuotedPerImage = Math.max(...vals)
      }

      if (
        requireQuotedCost &&
        !isReconcilingInFlightRequest &&
        (providerQuotedPerImage == null || !Number.isFinite(providerQuotedPerImage))
      ) {
        const unknownCostMsg = `Custo por imagem do modelo "${chosenModelOption?.id ?? input.imageModel ?? 'padrão'}" não pôde ser verificado no FlowPilot (custo desconhecido ≠ gratuito). Geração bloqueada sem reservar créditos nem clicar no Google Flow.`
        if (asyncJobId) {
          await this.asyncJobManager.failJob({
            jobId: asyncJobId,
            errorCode: 'PROVIDER_COST_NOT_IDENTIFIED',
            errorMessage: unknownCostMsg,
          })
        }
        return {
          status: 'fatal_error',
          requestId: input.requestId,
          error: { code: 'PROVIDER_COST_NOT_IDENTIFIED', message: unknownCostMsg },
          data: {
            availableImageModels: availableImageModels.map((m) => ({
              id: m.id,
              credits: m.credits ?? null,
            })),
          },
        }
      }

      if (
        effectiveExpectedFreeOnly &&
        !isReconcilingInFlightRequest &&
        providerQuotedPerImage != null &&
        providerQuotedPerImage > 0
      ) {
        const becamePaidMsg = `A modalidade "${chosenModelOption?.id ?? input.imageModel ?? 'imagem'}" deixou de ser gratuita no Google Flow (custo atual: ${providerQuotedPerImage} créditos/imagem) e a autorização atual não permite cobrança. Fila pausada sem consumir créditos.`
        if (asyncJobId) {
          await this.asyncJobManager.failJob({
            jobId: asyncJobId,
            errorCode: 'FREE_MODALITY_BECAME_PAID',
            errorMessage: becamePaidMsg,
          })
        }
        return {
          status: 'needs_approval',
          requestId: input.requestId,
          error: { code: 'FREE_MODALITY_BECAME_PAID', message: becamePaidMsg },
          data: {
            requestedModel: chosenModelOption?.id ?? input.imageModel ?? null,
            quotedCredits: providerQuotedPerImage,
            noAutomaticFallbackApplied: true,
          },
        }
      }

      const effectiveUnitReserve =
        providerQuotedPerImage != null
          ? providerQuotedPerImage
          : (input.fallbackCreditsPerImageIfUnquoted ?? 0)
      const reservedCreditsForJob = isReconcilingInFlightRequest
        ? (existingLedgerForRequest?.reservedCredits ?? Number((effectiveUnitReserve * variants).toFixed(4)))
        : Number((effectiveUnitReserve * variants).toFixed(4))

      if (
        !isReconcilingInFlightRequest &&
        reservedCreditsForJob > 0 &&
        flowBalanceBefore != null &&
        flowBalanceBefore < reservedCreditsForJob
      ) {
        const balMsg = `Saldo real da conta Google Flow (${flowBalanceBefore} créditos) é inferior ao custo necessário (${reservedCreditsForJob} créditos).`
        if (asyncJobId) {
          await this.asyncJobManager.failJob({
            jobId: asyncJobId,
            errorCode: 'PROVIDER_FLOW_BALANCE_INSUFFICIENT',
            errorMessage: balMsg,
          })
        }
        return {
          status: 'fatal_error',
          requestId: input.requestId,
          error: {
            code: 'PROVIDER_FLOW_BALANCE_INSUFFICIENT',
            message: balMsg,
          },
        }
      }

      // 6. Resolver projeto isolado do Google Flow (cria no 1º job e reutiliza nos seguintes)
      const getProjTitle = (p: { name?: string; title?: string }) =>
        (p.name || p.title || '').trim()

      let boundFlowProjectId =
        input.flowProjectIdOverride?.trim() || graphRecord.flowProjectId || null
      const desiredNewProjectTitle =
        input.flowNewProjectTitle?.trim() ||
        graphRecord.flowProjectTitle ||
        `Atlas AI Studio — ${project.name}`

      const projectsBeforeIds = new Set<string>()
      if (!boundFlowProjectId && this.provider.listFlowProjects) {
        const existingProjects = await this.provider.listFlowProjects().catch(() => [])
        for (const p of existingProjects) {
          projectsBeforeIds.add(p.id)
          if (getProjTitle(p) === desiredNewProjectTitle && !boundFlowProjectId) {
            boundFlowProjectId = p.id
          }
        }
      }

      let externalJobId = ''
      let recoveredFromCloudMedia = false
      let recoveredCloudMediaItems: FlowPilotMediaItem[] = []
      const pollStages: Array<{ atIso: string; status: string; stageLabel?: string }> = []
      let finalJob: Awaited<ReturnType<FlowProvider['getJob']>> | null = null

      if (isReconcilingInFlightRequest && existingLedgerForRequest?.providerJobId) {
        // MODO RECONCILIAÇÃO DE JOB EM VOO (sem duplicar POST /jobs!):
        ledgerReserved = true
        externalJobId = existingLedgerForRequest.providerJobId
        pollStages.push({
          atIso: new Date().toISOString(),
          status: 'reconciling_existing_job',
          stageLabel: `Reconciliando job externo ${externalJobId}`,
        })

        if (asyncJobId) {
          await this.asyncJobManager.recordCheckpoint({
            jobId: asyncJobId,
            status: 'reconciling',
            checkpoint: 'reconciling_provider_job',
            progressPercent: 45,
            stageLabel: `Reconciliando job ${externalJobId} no FlowPilot`,
            providerJobId: externalJobId,
          })
        }

        const pollHardDeadline = Date.now() + FLOWPILOT_QUEUED_HARD_CAP_MS
        let pollDeadline = Date.now() + this.maxPollTimeoutMs
        let lastStageKey = ''
        while (Date.now() < Math.min(pollDeadline, pollHardDeadline)) {
          renewFlowSessionLease('video_queue', 120_000)
          const jobState = await this.provider.getJob(externalJobId)
          // Na fila serial do FlowPilot (atrás de outra produção/perfil) o prazo de execução ainda não corre.
          if (jobState.status === 'queued') pollDeadline = Math.max(pollDeadline, Date.now() + this.maxPollTimeoutMs)
          const stageKey = `${jobState.status}:${jobState.stageLabel ?? ''}`
          if (stageKey !== lastStageKey) {
            pollStages.push({
              atIso: new Date().toISOString(),
              status: jobState.status,
              stageLabel: jobState.stageLabel ?? undefined,
            })
            lastStageKey = stageKey
          }
          if (
            jobState.status === 'completed' ||
            jobState.status === 'failed' ||
            jobState.status === 'cancelled'
          ) {
            finalJob = jobState
            break
          }
          await new Promise((r) => setTimeout(r, this.pollIntervalMs))
        }

        // Caso o daemon FlowPilot tenha reiniciado (marcando o job local como 'interrupted'),
        // verifica no projeto isolado do Google Flow se a mídia foi concluída na nuvem!
        if (
          (!finalJob || finalJob.status !== 'completed' || !finalJob.assets?.length) &&
          boundFlowProjectId &&
          this.provider.listProjectMedia &&
          this.provider.downloadExistingMedia
        ) {
          const allLedgerRows = aiStudioRepository.listCostLedgerByRun(input.runId)
          const alreadyClaimedMediaIds = new Set<string>()
          for (const row of allLedgerRows) {
            if (row.status !== 'committed') continue
            const dl = Array.isArray(row.metadata?.downloadedFiles)
              ? (row.metadata.downloadedFiles as Array<{ remoteMediaId?: string }>)
              : []
            for (const item of dl) {
              if (item.remoteMediaId) alreadyClaimedMediaIds.add(item.remoteMediaId)
            }
          }

          const cloudMedia = await this.provider.listProjectMedia(boundFlowProjectId, 15).catch(() => [])
          const unclaimedImages = cloudMedia.filter((m) => {
            const mId = (m as { id?: string }).id || m.mediaId
            return m.type === 'image' && Boolean(mId) && !alreadyClaimedMediaIds.has(mId)
          })

          if (unclaimedImages.length > 0) {
            recoveredFromCloudMedia = true
            recoveredCloudMediaItems = unclaimedImages.slice(0, variants)
            pollStages.push({
              atIso: new Date().toISOString(),
              status: 'recovered_from_flow_project_media',
              stageLabel: `Recuperada(s) ${recoveredCloudMediaItems.length} imagem(ns) já gerada(s) no projeto isolado ${boundFlowProjectId}`,
            })
          }
        }
      }

      // Se era reconciliação e o job NÃO gerou mídia na nuvem, libera a reserva anterior sem imputar variação externa da conta
      if (
        isReconcilingInFlightRequest &&
        !recoveredFromCloudMedia &&
        (!finalJob || finalJob.status !== 'completed' || !finalJob.assets?.length)
      ) {
        const jobReportedBilled =
          finalJob && typeof finalJob.creditsUsed === 'number' ? finalJob.creditsUsed : 0
        await withSerializedDbMutation(() => {
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: input.requestId,
            status: jobReportedBilled > 0 ? 'committed' : 'released',
            actualCredits: jobReportedBilled,
            actualUsd: 0,
            generatedImagesCount: 0,
            providerJobId: externalJobId,
            errorCode: 'RECONCILED_INTERRUPTED_WITHOUT_OUTPUT',
          })
        })
        if (asyncJobId) {
          await this.asyncJobManager.failJob({
            jobId: asyncJobId,
            errorCode: 'RECONCILED_INTERRUPTED_JOB_NO_MEDIA',
            errorMessage: `Job anterior ${externalJobId} reconciliado sem mídia gerada; reserva liberada.`,
            providerJobId: externalJobId,
          })
        }
        return {
          status: 'retryable_error',
          requestId: input.requestId,
          jobId: externalJobId,
          error: {
            code: 'RECONCILED_INTERRUPTED_JOB_NO_MEDIA',
            message: `O job anterior "${externalJobId}" foi interrompido sem mídia gerada no projeto Flow (créditos cobrados pelo job: ${jobReportedBilled}). Reserva liberada com segurança.`,
          },
        }
      }

      if (!isReconcilingInFlightRequest) {
        // 7. Registra a operação atomicamente no ledger de monitoramento financeiro ANTES de POST /jobs (sem tetos manuais)
        const atomicReservation = await withSerializedDbMutation(() => {
          const maxRemainingCredits = Math.max(20, Math.ceil(reservedCreditsForJob))

          aiStudioRepository.reserveCostLedgerEntry({
            ownerUserId: input.ownerUserId,
            projectId: input.projectId,
            runId: input.runId,
            approvalId: ledgerAnchor.id,
            requestId: input.requestId,
            toolName: 'flow_generate_image',
            referenceId: refId,
            generatedImagesCount: variants,
            providerQuotedCredits:
              providerQuotedPerImage != null ? providerQuotedPerImage * variants : null,
            metadata: {
              refId,
              variants,
              chosenModel: chosenModelOption?.id ?? input.imageModel ?? 'flow_default_image_model',
              providerQuotedPerImage,
              flowBalanceBefore,
              ingredientRefIds: verifiedIngredients.map((i) => i.sourceRefId),
              transportAudits: verifiedIngredients.map((i) => i.transportAudit),
            },
            isMock: false,
            reservedCredits: reservedCreditsForJob,
            reservedUsd: 0,
            initialStatus: 'reserved',
          })

          return { ok: true as const, maxRemainingCredits }
        })
        ledgerReserved = true

        if (asyncJobId) {
          await this.asyncJobManager.recordCheckpoint({
            jobId: asyncJobId,
            status: 'running',
            checkpoint: 'credits_reserved_submitting',
            progressPercent: 40,
            stageLabel: `Submetendo geração de ${refId} ao Google Flow`,
          })
        }

        // 8. Submeter geração ao Google Flow via FlowPilot (FORA do lock de banco!)
        let submission: Awaited<ReturnType<FlowProvider['submitImage']>>
        try {
          submission = await this.provider.submitImage({
            idempotencyKey: input.requestId,
            projectId: input.projectId,
            batchId: `poc4a-${input.runId}`,
            sceneId: refId,
            sceneNumber: 1,
            prompt,
            variants,
            flowProjectId: boundFlowProjectId,
            flowNewProjectTitle: boundFlowProjectId ? null : desiredNewProjectTitle,
            uploadRightsConsented: verifiedIngredients.length > 0 ? true : false,
            references: verifiedIngredients.map((src, idx) => ({
              id: `ing-${idx + 1}-${src.sourceRefId}`,
              name: src.sourceRefId,
              type: inferFlowRefTypeForNode(src.sourceNodeKind),
              localPath: src.uploadTransportPath,
              origin: 'project_folder' as FlowImageSourceOrigin,
              fileHash: src.transportAudit.dispatchedToProvider.sha256 ?? null,
              approvalStatus: 'approved' as FlowImageApprovalStatus,
              reusable: true,
              uploadRightsConsented: true,
            })),
            settings: {
              aspectRatio,
              durationSec: 8,
              resolution: '1080p',
              videoModel: '',
              imageModel: chosenModelOption?.id ?? input.imageModel ?? '',
              priority: 'normal',
              imageVariants: variants,
              maxCreditsPerJob: Math.min(
                20,
                atomicReservation.maxRemainingCredits,
                input.maxCreditsPerJob != null && input.maxCreditsPerJob >= 0
                  ? input.maxCreditsPerJob
                  : Number.POSITIVE_INFINITY,
              ),
            },
          })
        } catch (submitErr) {
          const msg = submitErr instanceof Error ? submitErr.message : String(submitErr)
          const isAmbiguousTimeout = /abort|timed?\s*out|timeout|econnreset|socket hang up/i.test(
            msg,
          )
          if (isAmbiguousTimeout) {
            await withSerializedDbMutation(() => {
              aiStudioRepository.updateCostLedgerEntryStatus({
                requestId: input.requestId,
                status: 'uncertain_needs_reconciliation',
                errorCode: 'SUBMIT_TRANSPORT_TIMEOUT',
                metadataPatch: { submitError: msg },
              })
            })
            if (asyncJobId) {
              await this.asyncJobManager.failJob({
                jobId: asyncJobId,
                errorCode: 'TRANSPORT_TIMEOUT_RECONCILE_FIRST',
                errorMessage: msg,
                recoverable: true,
              })
            }
            return {
              status: 'retryable_error',
              requestId: input.requestId,
              error: {
                code: 'TRANSPORT_TIMEOUT_RECONCILE_FIRST',
                message: `Timeout de transporte durante POST /jobs no FlowPilot (${msg}). Reserva mantida como uncertain_needs_reconciliation para impedir cobrança duplicada.`,
              },
            }
          }

          await withSerializedDbMutation(() => {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: input.requestId,
              status: 'released',
              actualCredits: 0,
              actualUsd: 0,
              generatedImagesCount: 0,
              errorCode: 'SUBMIT_REJECTED_BEFORE_EXECUTION',
              metadataPatch: { submitError: msg },
            })
          })
          if (asyncJobId) {
            await this.asyncJobManager.failJob({
              jobId: asyncJobId,
              errorCode: 'FLOWPILOT_SUBMIT_FAILED',
              errorMessage: msg,
            })
          }
          return {
            status: 'retryable_error',
            requestId: input.requestId,
            error: {
              code: 'FLOWPILOT_SUBMIT_FAILED',
              message: msg,
            },
          }
        }

        externalJobId = submission.externalJobId
        await withSerializedDbMutation(() => {
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: input.requestId,
            status: 'reserved',
            providerJobId: externalJobId,
          })
        })

        if (asyncJobId) {
          await this.asyncJobManager.recordCheckpoint({
            jobId: asyncJobId,
            status: 'awaiting_provider',
            checkpoint: 'provider_polling',
            progressPercent: 55,
            stageLabel: `Aguardando geração no Google Flow (job ${externalJobId})`,
            providerJobId: externalJobId,
          })
        }

        // 9. Monitorar progresso até conclusão (FORA do lock de banco — 0ms de bloqueio da UI/Broker!)
        const pollHardDeadline = Date.now() + FLOWPILOT_QUEUED_HARD_CAP_MS
        let pollDeadline = Date.now() + this.maxPollTimeoutMs
        let lastStageKey = ''

        while (Date.now() < Math.min(pollDeadline, pollHardDeadline)) {
          renewFlowSessionLease('video_queue', 120_000)
          const jobState = await this.provider.getJob(externalJobId)
          // Na fila serial do FlowPilot (atrás de outra produção/perfil) o prazo de execução ainda não corre.
          if (jobState.status === 'queued') pollDeadline = Math.max(pollDeadline, Date.now() + this.maxPollTimeoutMs)
          const stageKey = `${jobState.status}:${jobState.stageLabel ?? ''}`
          if (stageKey !== lastStageKey) {
            pollStages.push({
              atIso: new Date().toISOString(),
              status: jobState.status,
              stageLabel: jobState.stageLabel ?? undefined,
            })
            lastStageKey = stageKey
            if (asyncJobId && jobState.status !== 'completed') {
              await this.asyncJobManager.recordCheckpoint({
                jobId: asyncJobId,
                status: 'awaiting_provider',
                checkpoint: `provider_stage:${jobState.status}`,
                progressPercent: 65,
                stageLabel: jobState.stageLabel || `Google Flow: ${jobState.status}`,
                providerJobId: externalJobId,
              })
            }
          }
          if (
            jobState.status === 'completed' ||
            jobState.status === 'failed' ||
            jobState.status === 'cancelled'
          ) {
            finalJob = jobState
            break
          }
          await new Promise((r) => setTimeout(r, this.pollIntervalMs))
        }

        if (!finalJob) {
          await withSerializedDbMutation(() => {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: input.requestId,
              status: 'uncertain_needs_reconciliation',
              providerJobId: externalJobId,
              errorCode: 'POLL_TIMEOUT',
            })
          })
          if (asyncJobId) {
            await this.asyncJobManager.failJob({
              jobId: asyncJobId,
              errorCode: 'FLOWPILOT_POLL_TIMEOUT',
              errorMessage: `Tempo limite excedido monitorando ${externalJobId}.`,
              recoverable: true,
              providerJobId: externalJobId,
            })
          }
          return {
            status: 'retryable_error',
            requestId: input.requestId,
            jobId: externalJobId,
            error: {
              code: 'FLOWPILOT_POLL_TIMEOUT',
              message: `Tempo limite excedido monitorando o job externo "${externalJobId}" no FlowPilot.`,
            },
          }
        }

        const settledJob = finalJob
        if (settledJob.status !== 'completed' || !settledJob.assets || settledJob.assets.length === 0) {
          await withSerializedDbMutation(() => {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: input.requestId,
              status: 'released',
              actualCredits: 0,
              actualUsd: 0,
              generatedImagesCount: 0,
              providerJobId: externalJobId,
              errorCode: 'PROVIDER_GENERATION_FAILED',
              metadataPatch: { errorMessage: settledJob.errorMessage ?? 'Sem assets retornados' },
            })
          })
          if (asyncJobId) {
            await this.asyncJobManager.failJob({
              jobId: asyncJobId,
              errorCode: 'FLOW_GENERATION_FAILED',
              errorMessage: finalJob.errorMessage || `Status final ${finalJob.status}`,
              providerJobId: externalJobId,
            })
          }
          return {
            status: 'retryable_error',
            requestId: input.requestId,
            jobId: externalJobId,
            error: {
              code: 'FLOW_GENERATION_FAILED',
              message:
                finalJob.errorMessage ||
                `O job externo "${externalJobId}" terminou com status "${finalJob.status}" sem imagens válidas.`,
            },
          }
        }
      }

      // Descobrir e persistir o ID do projeto isolado recém-criado no Google Flow
      if (!boundFlowProjectId && this.provider.listFlowProjects) {
        const afterProjects = await this.provider.listFlowProjects().catch(() => [])
        const exactByName = afterProjects.find((p) => getProjTitle(p) === desiredNewProjectTitle)
        const newlyCreated = afterProjects.find((p) => !projectsBeforeIds.has(p.id))
        boundFlowProjectId = exactByName?.id ?? newlyCreated?.id ?? afterProjects[0]?.id ?? null
      }

      if (asyncJobId) {
        await this.asyncJobManager.recordCheckpoint({
          jobId: asyncJobId,
          status: 'downloading',
          checkpoint: 'downloading_and_verifying',
          progressPercent: 85,
          stageLabel: `Baixando e validando arquivo(s) soberano(s) de ${refId}`,
          providerJobId: externalJobId,
        })
      }

      // 10 & 11. Download e verificação rigorosa de integridade de cada imagem gerada (PNG original soberano!)
      const nextVersionBase = targetNode.currentVersion + 1
      const downloadedRecords: Array<{
        index: number
        localPath: string
        relativePath: string
        sha256: string
        fileSize: number
        mimeType: string
        width: number | null
        height: number | null
        flowImageMetaId: string
        remoteMediaId: string | null
        modelUsed: string | null
      }> = []

      const totalDownloadItems = recoveredFromCloudMedia
        ? recoveredCloudMediaItems.length
        : (finalJob?.assets?.length ?? 0)

      for (let i = 0; i < totalDownloadItems; i += 1) {
        const suffix = totalDownloadItems > 1 ? `_var${i + 1}` : ''
        let dlInfo: FlowDownloadedAssetInfo
        let remoteMediaId: string | null = null
        let itemModelUsed: string | null =
          (typeof existingLedgerForRequest?.metadata?.chosenModel === 'string'
            ? existingLedgerForRequest.metadata.chosenModel
            : null) ??
          chosenModelOption?.id ??
          null

        if (recoveredFromCloudMedia) {
          const mediaItem = recoveredCloudMediaItems[i]!
          const mId = (mediaItem as { id?: string }).id || mediaItem.mediaId
          remoteMediaId = mId
          const relTarget = path.join(
            '04_Referencias',
            'generated',
            `${refId}_v${nextVersionBase}${suffix}.png`,
          )
          const absTarget = resolveSafeProjectPath(projectRootDir, relTarget)
          dlInfo = await this.provider.downloadExistingMedia!(
            mId,
            boundFlowProjectId ?? undefined,
            absTarget,
          )
        } else {
          const assetRef = finalJob!.assets![i]!
          const ext = extFromMime(assetRef.mimeType)
          const relTarget = path.join(
            '04_Referencias',
            'generated',
            `${refId}_v${nextVersionBase}${suffix}${ext}`,
          )
          const absTarget = resolveSafeProjectPath(projectRootDir, relTarget)
          dlInfo = await this.provider.downloadAsset(assetRef, absTarget)
          remoteMediaId =
            typeof assetRef.metadata?.mediaId === 'string' ? assetRef.metadata.mediaId : assetRef.id
          if (typeof finalJob?.modelUsed === 'string' && finalJob.modelUsed.trim()) {
            itemModelUsed = finalJob.modelUsed.trim()
          } else if (typeof assetRef.metadata?.modelUsed === 'string' && assetRef.metadata.modelUsed.trim()) {
            itemModelUsed = assetRef.metadata.modelUsed.trim()
          }

          // Defesa em profundidade contra corrida de upload no grid: um arquivo enviado pelo usuário não tem menu 4K
          // e volta como .jpg com título igual ao arquivo de transporte; a imagem gerada fica logo acima no projeto.
          if (
            ext !== '.png' &&
            verifiedIngredients.length > 0 &&
            boundFlowProjectId &&
            this.provider.listProjectMedia &&
            this.provider.downloadExistingMedia
          ) {
            const uploadedNames = new Set(
              verifiedIngredients.flatMap((ing) => {
                const fn = ing.transportAudit.dispatchedToProvider.fileName
                return [fn.toLowerCase(), path.parse(fn).name.toLowerCase()]
              }),
            )
            const knownGraphIds = new Set(
              Object.values(graphRecord.graph.nodes).flatMap((n) =>
                (n.versionHistory ?? [])
                  .map((vh) => (vh as { remoteMediaId?: string | null }).remoteMediaId)
                  .filter((id): id is string => Boolean(id)),
              ),
            )
            const isUploadTitle = (title: string | undefined) => {
              const clean = (title ?? '').trim().toLowerCase()
              if (!clean) return false
              for (const u of uploadedNames) {
                if (clean === u || clean.startsWith(u)) return true
              }
              return false
            }
            for (let attempt = 0; attempt < 10; attempt += 1) {
              const cloudItems = await this.provider
                .listProjectMedia(boundFlowProjectId, 8)
                .catch(() => [] as FlowPilotMediaItem[])
              const getItemId = (m: FlowPilotMediaItem) =>
                ((m as { id?: string }).id || m.mediaId || '').trim()
              const matchedReturned = cloudItems.find((m) => getItemId(m) === remoteMediaId)
              if (matchedReturned && !isUploadTitle(matchedReturned.title)) {
                break
              }
              const realGenerated = cloudItems.find((m) => {
                const cid = getItemId(m)
                const mType = (
                  (m as { type?: string; kind?: string }).type ||
                  (m as { kind?: string }).kind ||
                  'image'
                ).toLowerCase()
                return (
                  Boolean(cid) &&
                  cid !== remoteMediaId &&
                  mType === 'image' &&
                  !isUploadTitle(m.title) &&
                  !knownGraphIds.has(cid)
                )
              })
              if (realGenerated) {
                const realId = getItemId(realGenerated)
                const pngRelTarget = path.join(
                  '04_Referencias',
                  'generated',
                  `${refId}_v${nextVersionBase}${suffix}.png`,
                )
                const pngAbsTarget = resolveSafeProjectPath(projectRootDir, pngRelTarget)
                const pngDl = await this.provider.downloadExistingMedia(
                  realId,
                  boundFlowProjectId,
                  pngAbsTarget,
                  '4k',
                )
                if (pngAbsTarget !== dlInfo.filePath && fs.existsSync(dlInfo.filePath)) {
                  await fs.promises.unlink(dlInfo.filePath).catch(() => undefined)
                }
                dlInfo = pngDl
                remoteMediaId = realId
                recoveredFromCloudMedia = true
                break
              }
              await new Promise((r) => setTimeout(r, 4_000))
            }
          }
        }

        const fileBuf = await fs.promises.readFile(dlInfo.filePath)
        const mediaCheck = validateDownloadedMediaBuffer(fileBuf, dlInfo.mimeType, 'image')
        if (!mediaCheck.valid) {
          throw new Error(
            `Falha de integridade na imagem baixada "${path.basename(dlInfo.filePath)}": ${mediaCheck.reason}`,
          )
        }
        const dims = extractImageDimensions(fileBuf)
        const sha256 = crypto.createHash('sha256').update(fileBuf).digest('hex')
        const relClean = toProjectRelativePath(projectRootDir, dlInfo.filePath)

        // 12. Registrar imagem no projeto com approvalStatus='pending', reusable=false, locked_at=null
        const registeredImg = await withSerializedDbMutation(() => {
          const reg = flowImagesRegistry.registerImage({
            projectId: input.projectId,
            localPath: dlInfo.filePath,
            name: `${targetNode.label} · v${nextVersionBase}${suffix}`,
            tagKey: targetNode.bracketTag ? targetNode.bracketTag.replace(/^\[|\]$/g, '') : refId,
            type: inferFlowRefTypeForNode(targetNode.nodeKind),
            origin: 'video_generated',
            approvalStatus: 'pending',
            reusable: false,
          })
          flowImagesRegistry.updateImageMeta(reg.id, {
            approvalStatus: 'pending',
            reusable: false,
            uploadRightsConsented: true,
          })
          aiStudioRepository.setReferenceLocked(input.projectId, reg.id, false)
          return reg
        })

        downloadedRecords.push({
          index: i,
          localPath: dlInfo.filePath,
          relativePath: relClean,
          sha256,
          fileSize: fileBuf.length,
          mimeType: mediaCheck.mimeType,
          width: dims.width,
          height: dims.height,
          flowImageMetaId: registeredImg.id,
          remoteMediaId,
          modelUsed: itemModelUsed,
        })
      }

      // 13. Consultar saldo pós-geração e consolidar consumo REAL de créditos no ledger
      const creditsAfter = this.provider.getCredits ? await this.provider.getCredits(true) : null
      const flowBalanceAfter = creditsAfter?.flowBalance?.credits ?? null
      const balanceDelta =
        flowBalanceBefore != null && flowBalanceAfter != null
          ? Math.max(0, flowBalanceBefore - flowBalanceAfter)
          : null

      const jobReportedCredits =
        finalJob && typeof finalJob.creditsUsed === 'number' && Number.isFinite(finalJob.creditsUsed)
          ? finalJob.creditsUsed
          : null
      const actualCreditsConsumed =
        jobReportedCredits != null && jobReportedCredits > 0
          ? jobReportedCredits
          : balanceDelta != null && balanceDelta > 0
            ? balanceDelta
            : jobReportedCredits != null
              ? jobReportedCredits
              : providerQuotedPerImage != null
                ? Number((providerQuotedPerImage * downloadedRecords.length).toFixed(4))
                : balanceDelta != null
                  ? balanceDelta
                  : reservedCreditsForJob

      const primaryImg = downloadedRecords[0]!
      const lineageUpdate = recordGeneratedReferenceInGraph(graphRecord.graph, {
        refId,
        localPath: primaryImg.localPath,
        relativePath: primaryImg.relativePath,
        sha256: primaryImg.sha256,
        fileSize: primaryImg.fileSize,
        mimeType: primaryImg.mimeType,
        flowImageMetaId: primaryImg.flowImageMetaId,
        externalJobId,
        flowProjectId: boundFlowProjectId,
        modelUsed: primaryImg.modelUsed,
        promptUsed: prompt,
        creditsUsed: actualCreditsConsumed,
        sourceOrigins: verifiedIngredients.map((s) => ({
          sourceRefId: s.sourceRefId,
          sourceNodeKind: s.sourceNodeKind,
          localPath: s.localPath,
          sha256: s.sha256,
          version: s.version,
          uploadRightsConsented: s.uploadRightsConsented,
        })),
      })

      const graphArtifact = writeAtomicJsonArtifact(
        projectRootDir,
        '04_Referencias',
        'DEPENDENCY_GRAPH_STATE.json',
        {
          projectId: input.projectId,
          runId: input.runId,
          flowProjectId: boundFlowProjectId,
          flowProjectTitle: desiredNewProjectTitle,
          savedAt: new Date().toISOString(),
          graph: lineageUpdate.nextGraph,
        },
      )

      const processingDurationMs = Date.now() - startedAtMs

      const sentReferencesAudit: SentFlowReferenceAuditEntry[] = verifiedIngredients.map((s) => {
        const normOrig = path.resolve(s.localPath).replace(/\//g, '\\').replace(/\\+/g, '\\').toLowerCase()
        const isOfficial =
          s.origin === 'user_official' ||
          s.sourceNodeKind === 'permanent_singer_identity' ||
          s.sourceNodeKind === 'permanent_band_identity' ||
          selectedArtistOfficialKeys.has(normOrig)
        return {
          refId: s.sourceRefId,
          label: s.label || graphRecord.graph.nodes[s.sourceRefId]?.label || s.sourceRefId,
          fileName: s.fileName || path.basename(s.localPath),
          ingredientType: s.ingredientType,
          sourceRole: s.sourceNodeKind,
          origin: isOfficial ? 'user_official' : 'project_derived',
          hierarchyPriority: s.hierarchyPriority,
          mandatoryOfficialIdentity: s.mandatoryOfficialIdentity,
          selectionReason: s.selectionReason,
          belongsToChannelId: project.channelId ?? null,
          originalPath: s.localPath,
          originalSha256: s.sha256,
          dispatchedPath: s.uploadTransportPath,
          dispatchedSha256: s.uploadTransportSha256,
          usedCdpDerivative: s.optimizedForCdp,
        }
      })

      const combinedAuditWarnings = [
        ...artistBindingCheck.warnings,
        ...ingredientSelection.warnings,
      ]

      const updatedSummary = await withSerializedDbMutation(
        () => {
          aiStudioRepository.saveVisualDependencyGraph({
            ownerUserId: input.ownerUserId,
            projectId: input.projectId,
            runId: input.runId,
            graph: lineageUpdate.nextGraph,
            flowProjectId: boundFlowProjectId,
            flowProjectTitle: desiredNewProjectTitle,
          })

          aiStudioRepository.saveGenerationReferenceAudit({
            ownerUserId: input.ownerUserId,
            projectId: input.projectId,
            runId: input.runId,
            channelId: project.channelId ?? null,
            artistProfileId: selectedArtistProfile?.id ?? null,
            requestId: input.requestId,
            targetKind: 'reference_image',
            targetRefOrSceneId: refId,
            provider: 'google_flow_flowpilot',
            referencesSent: sentReferencesAudit,
            crossArtistCheckPassed: true,
            officialPriorityEnforced: ingredientSelection.officialIdentityPreserved,
            missingMandatoryWarnings: combinedAuditWarnings,
          })

          if (input.editExistingVersion || input.revisionReason) {
            aiStudioRepository.recordDecisionEvent({
              ownerUserId: input.ownerUserId,
              projectId: input.projectId,
              runId: input.runId,
              targetKind: 'reference',
              targetId: refId,
              decision: 'revision_requested',
              reason:
                input.revisionReason?.trim() ||
                `Nova versão v${lineageUpdate.updatedNode.currentVersion} de "${refId}" gerada por edição seletiva.`,
              diff: {
                fromVersion: targetNode.currentVersion,
                toVersion: lineageUpdate.updatedNode.currentVersion,
                previousVersionPreserved: true,
                previousSha256: targetNode.currentSha256,
                newSha256: primaryImg.sha256,
                editExistingVersion: Boolean(input.editExistingVersion),
                flaggedDownstreamRefIds: lineageUpdate.flaggedDownstreamRefIds,
                flaggedDependentSceneIds: lineageUpdate.flaggedDependentSceneIds,
              },
              actor: 'user',
            })
          }

          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: input.requestId,
            status: 'committed',
            actualCredits: actualCreditsConsumed,
            actualUsd: 0,
            generatedImagesCount: downloadedRecords.length,
            providerJobId: externalJobId,
            errorCode: null,
            metadataPatch: {
              flowProjectId: boundFlowProjectId,
              flowProjectTitle: desiredNewProjectTitle,
              flowBalanceBefore,
              flowBalanceAfter,
              balanceDelta,
              recoveredFromCloudMedia,
              jobReportedCredits: finalJob?.creditsUsed ?? null,
              processingDurationMs,
              sentReferencesAudit,
              artistChannelId: project.channelId ?? null,
              artistProfileId: selectedArtistProfile?.id ?? null,
              transportAudits: verifiedIngredients.map((s) => s.transportAudit),
              downloadedFiles: downloadedRecords.map((d) => ({
                relativePath: d.relativePath,
                sha256: d.sha256,
                fileSize: d.fileSize,
                width: d.width,
                height: d.height,
                flowImageMetaId: d.flowImageMetaId,
                remoteMediaId: d.remoteMediaId,
              })),
            },
          })

          return aiStudioRepository.getApprovalLedgerSummary(ledgerAnchor.id)
        },
        { flush: true },
      )

      const acceptUploadRightsAfter = this.provider.ensureSafeAcceptUploadRightsFalse
        ? await this.provider.ensureSafeAcceptUploadRightsFalse(true)
        : false

      sessionLease.release()
      sessionLeaseReleased = true
      const arbitrationAfter = inspectFlowSessionArbitration()

      const response: ToolResultEnvelope = {
        status: 'ok',
        requestId: input.requestId,
        jobId: externalJobId,
        cost: {
          estimatedCredits: reservedCreditsForJob,
          confirmedCredits: actualCreditsConsumed,
          estimatedUsd: 0,
          confirmedUsd: 0,
          cumulativeReservedCredits: updatedSummary.committedOrReservedCredits,
          cumulativeReservedUsd: updatedSummary.committedOrReservedUsd,
          mock: false,
        },
        artifacts: [
          ...downloadedRecords.map((d) => ({
            id: d.flowImageMetaId,
            role: `generated_reference:${refId}`,
            relativePath: d.relativePath,
            sha256: d.sha256,
          })),
          {
            id: `dep-graph-${input.runId.slice(0, 8)}`,
            role: 'visual_dependency_graph',
            relativePath: graphArtifact.relativePath,
            sha256: graphArtifact.sha256,
          },
        ],
        data: {
          referenceId: refId,
          asyncJobId,
          externalJobId,
          flowProjectId: boundFlowProjectId,
          flowProjectTitle: desiredNewProjectTitle,
          promptUsed: prompt,
          modelUsed: primaryImg.modelUsed,
          uploadedIngredients: verifiedIngredients.map((s) => ({
            sourceRefId: s.sourceRefId,
            sourceNodeKind: s.sourceNodeKind,
            label: s.label,
            fileName: s.fileName || path.basename(s.localPath),
            ingredientType: s.ingredientType,
            origin: s.origin,
            hierarchyPriority: s.hierarchyPriority,
            mandatoryOfficialIdentity: s.mandatoryOfficialIdentity,
            selectionReason: s.selectionReason,
            localPath: s.localPath,
            sha256: s.sha256,
            version: s.version,
            uploadRightsConsented: s.uploadRightsConsented,
            optimizedForCdp: s.optimizedForCdp,
            uploadTransportFileName: path.basename(s.uploadTransportPath),
            uploadTransportSha256: s.uploadTransportSha256,
            uploadTransportBytes: s.uploadTransportBytes,
            transportAudit: s.transportAudit,
          })),
          ingredientSelectionAudit: {
            maxIngredientsApplied: ingredientSelection.maxIngredientsApplied,
            officialIdentityPreserved: ingredientSelection.officialIdentityPreserved,
            deferredByLimit: ingredientSelection.deferredByLimit,
            warnings: combinedAuditWarnings,
          },
          generatedImages: downloadedRecords,
          humanApprovalGovernance: {
            approvalStatus: 'pending',
            locked: false,
            autoApprovedByAi: false,
          },
          dependencyPropagation: {
            newVersion: lineageUpdate.updatedNode.currentVersion,
            flaggedDownstreamRefIds: lineageUpdate.flaggedDownstreamRefIds,
            flaggedDependentSceneIds: lineageUpdate.flaggedDependentSceneIds,
          },
          providerCreditAudit: {
            providerQuotedPerImage,
            reservedCreditsForJob,
            jobReportedCredits: finalJob?.creditsUsed ?? null,
            recoveredFromCloudMedia,
            flowBalanceBefore,
            flowBalanceAfter,
            balanceDelta,
            actualCreditsCommitted: actualCreditsConsumed,
            cumulativeCreditsUsed: updatedSummary.committedOrReservedCredits,
            cumulativeImagesGenerated: updatedSummary.totalGeneratedImagesCount,
            distinctReferencesGenerated: updatedSummary.distinctReferencesCount,
          },
          sessionAndSafetyTelemetry: {
            flowPilotStartedNow: ensureRes.started,
            flowPilotAlreadyRunning: ensureRes.alreadyRunning,
            flowPilotVersion: healthReport?.version ?? caps.flowPilotVersion ?? null,
            compatHookHeader: healthReport?.compatHeader ?? null,
            doctorSignedIn: doctor.signedIn,
            arbitrationOwnerBefore: arbitrationBefore.owner,
            arbitrationOwnerDuring: arbitrationDuring.owner,
            arbitrationLeaseId: sessionLease.leaseId,
            sessionLeaseReleased,
            arbitrationOwnerAfter: arbitrationAfter.owner,
            acceptUploadRightsResetToFalse: acceptUploadRightsAfter === false,
            pollStages,
            processingDurationMs,
          },
        },
      }

      await withSerializedDbMutation(() => {
        aiStudioRepository.saveIdempotentResponse(
          input.requestId,
          input.projectId,
          'flow_generate_image',
          response,
          input.ownerUserId,
        )
      })

      if (asyncJobId) {
        await this.asyncJobManager.completeJob({
          jobId: asyncJobId,
          providerJobId: externalJobId,
          reconciled: isReconcilingInFlightRequest,
          result: {
            referenceId: refId,
            generatedCount: downloadedRecords.length,
            actualCreditsConsumed,
          },
        })
      }

      return response
    } catch (unexpectedErr) {
      const msg = unexpectedErr instanceof Error ? unexpectedErr.message : String(unexpectedErr)
      if (ledgerReserved) {
        await withSerializedDbMutation(() => {
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: input.requestId,
            status: 'uncertain_needs_reconciliation',
            errorCode: 'UNEXPECTED_EXECUTION_ERROR',
            metadataPatch: { error: msg },
          })
        })
      }
      if (asyncJobId) {
        await this.asyncJobManager.failJob({
          jobId: asyncJobId,
          errorCode: 'UNEXPECTED_EXECUTION_ERROR',
          errorMessage: msg,
          recoverable: ledgerReserved,
        })
      }
      throw unexpectedErr
    } finally {
      if (this.provider.ensureSafeAcceptUploadRightsFalse) {
        await this.provider.ensureSafeAcceptUploadRightsFalse(true).catch(() => false)
      }
      if (!sessionLeaseReleased) {
        sessionLease.release()
      }
    }
  }
}

export const defaultFlowReferenceGenerationService = new FlowReferenceGenerationService()
