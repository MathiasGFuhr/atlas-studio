import crypto from 'node:crypto'
import {
  applyMusicianIdentityLock,
  applySingerIdentityLock,
  referenceNodeInvolvesMusician,
  referenceNodeInvolvesSinger,
  type OfficialSingerIdentityTraits,
} from '../../../shared/aiStudio/singerIdentityLock'
import { resolveEffectiveStageDirector, type ResolvedStageDirector } from '../../../shared/aiStudio/productionDirectorConfig'
import { applyGlobalImageRealismPolicy } from '../../../shared/aiStudio/photographicRealismPolicy'
import { mapProviderTimingsToStagePatch, sharedFlowStageTimings } from '../flow/flowStageTimings'
import { sharedBackground4kUpgradeCoordinator } from '../flow/background4kUpgradeCoordinator'
import { defaultSingerIdentityTraitsService, type SingerIdentityTraitsService } from './singerIdentityTraits'
import fs from 'node:fs'
import os from 'node:os'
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
  FlowPilotHttpError,
  FlowPilotHttpProvider,
  resolveFlowPilotToken,
  validateDownloadedMediaBuffer,
  type FlowPilotHealthConcurrencyTelemetry,
} from '../flow/video/FlowPilotHttpProvider'
import {
  FlowPilotServiceManager,
  resolveNodeRuntimeWithCompatHook,
  resolveSelectorCompatRegisterPath,
} from '../flow/video/FlowPilotServiceManager'
import {
  evaluateFlowPilotCompatibility,
  FLOWPILOT_COMPAT_HEADER_NAME,
  FLOWPILOT_COMPAT_HOOK_VERSION,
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
  FlowProviderJobResult,
} from '../flow/video/FlowProvider'
import { logger } from '../logging/logger'
import { classifyFlowError, isTransientFlowUiControlOptionError } from '../flow/flowErrorTaxonomy'
import {
  buildFlowPreflightCacheKey,
  buildIngredientUploadCacheKey,
  extractFlowAccountIdentity,
  getCachedIngredientTransport,
  getObservedFlowAccountId,
  getValidFlowPreflight,
  invalidateFlowPreflightCache,
  invalidateFlowPreflightForError,
  isFlowSessionBusyError,
  observeFlowPilotInstance,
  recordFlowPreflightSuccess,
  runDedupedFlowPreflight,
  setCachedIngredientTransport,
} from '../flow/flowPreflightCache'
import {
  buildFlowProjectUrl,
  extractMediaIdsFromText,
  isFlowTimeoutOrPostSubmitUncertainError,
} from './remoteFlowReconciliation'
import {
  AiStudioAsyncJobManager,
  defaultAiStudioAsyncJobManager,
} from './AiStudioAsyncJobManager'
import { reserveCostBeforeDispatch } from './costReservation'
import { withSerializedDbMutation } from './dbMutationSerializer'
import {
  recordCanonicalFlowProjectBinding,
  resolveOrRecoverFlowProjectBinding,
} from './flowProjectBindingManager'
import {
  FLOWPILOT_IDLE_DEFAULT_MAX_WAIT_MS,
  FLOWPILOT_IDLE_DEFAULT_POLL_MS,
  FLOWPILOT_QUEUED_HARD_CAP_MS,
  isFlowSelftestPassCached,
  markFlowSelftestPass,
  withFlowPilotPreflightLock,
  isFlowPilotProvablyIdle,
  type FlowPilotJobListerLike,
} from '../flow/flowPilotIdleGate'
import { resolveAtlasInstanceIsolation } from '../flow/flowInstanceIsolation'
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
import { isImageFileDecodable } from './imageDecodability'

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

function buildRunPhotorealismContextForRef(runId: string, extraContext?: string): string {
  const parts: string[] = []
  try {
    if (typeof aiStudioRepository?.getLatestVisualBible === 'function') {
      const vb = aiStudioRepository.getLatestVisualBible(runId)
      if (vb) {
        parts.push(
          [
            vb.visualConceptSummary,
            vb.geographyAndFloorPlan,
            vb.lightingDirection,
            ...(vb.materialsAndPalette ?? []),
            ...(vb.continuityRules ?? []),
          ]
            .filter(Boolean)
            .join(' '),
        )
      }
    }
    if (typeof aiStudioRepository?.listConcepts === 'function') {
      const concepts = aiStudioRepository.listConcepts(runId)
      const selected = concepts.find((c) => c.status === 'approved') ?? concepts[0]
      if (selected) {
        parts.push(
          [
            selected.title,
            selected.artisticConcept,
            selected.summaryScript,
            selected.cinematographyLanguage,
            selected.brollStrategy,
            ...(selected.locations ?? []),
          ]
            .filter(Boolean)
            .join(' '),
        )
      }
    }
  } catch {
    // Context lookup is optional
  }
  if (extraContext?.trim()) parts.push(extraContext.trim())
  return parts.join('\n')
}

function isTransientFlowPollOrDownloadError(err: unknown): { transient: boolean; notFound: boolean; authError: boolean } {
  const msg = err instanceof Error ? err.message : String(err ?? '')
  const status = err instanceof FlowPilotHttpError ? err.status : null
  const code = err instanceof FlowPilotHttpError ? (err.code ?? '').toLowerCase() : ''
  const notFound =
    status === 404 ||
    code === 'job_not_found' ||
    /\b404\b|not\s*found|n[aã]o\s+encontrad/i.test(msg)
  const authError =
    status === 401 ||
    status === 403 ||
    code === 'signed_out' ||
    /signed_out|n[aã]o\s+autenticad|unauthorized/i.test(msg)
  if (notFound || authError) {
    return { transient: false, notFound, authError }
  }
  const transient =
    status === 408 ||
    status === 409 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    code === 'job_running' ||
    code === 'rate_limited' ||
    /abort|timeout|timed?\s*out|econnreset|econnrefused|etimedout|epipe|socket|fetch\s+failed|network|temporar|rate\s*limit|502|503|504|429|ocupad/i.test(
      msg,
    )
  return { transient, notFound: false, authError: false }
}

function computeBoundedBackoffMs(attempt: number, baseMs: number, maxMs: number): number {
  const safeAttempt = Math.max(1, Math.floor(attempt))
  return Math.min(maxMs, Math.round(baseMs * Math.pow(1.8, safeAttempt - 1)))
}

function inferFlowRefTypeForNode(nodeKind: string): FlowImageRefType {
  if (nodeKind.includes('singer')) return 'cantor'
  if (nodeKind.includes('band') || nodeKind.includes('musician')) return 'banda'
  if (nodeKind.includes('architecture') || nodeKind === 'stage_master_composition') return 'cenario'
  if (nodeKind.includes('narrative_character')) return 'personagem'
  if (nodeKind === 'vehicle_or_prop') return 'objeto'
  return 'outro'
}

const injectedProviderScopeIds = new WeakMap<object, number>()
let nextInjectedProviderScopeId = 1

function resolveFlowPreflightScope(
  httpUrl: string,
  provider: object,
  usesCustomProvider: boolean,
): string {
  const normUrl = httpUrl.replace(/\/+$/, '').toLowerCase()
  if (!usesCustomProvider || provider instanceof FlowPilotHttpProvider) {
    return `http:${normUrl}`
  }
  let id = injectedProviderScopeIds.get(provider)
  if (!id) {
    id = nextInjectedProviderScopeId++
    injectedProviderScopeIds.set(provider, id)
  }
  return `injected:${id}:${normUrl}`
}

interface RefPreflightCachedPayload {
  flowPilotVersion: string | null
  compatHeader: string | null
  doctorSignedIn: boolean
  accountId: string
  providerMaxRefs: number | null
  chosenModelId: string
  providerQuotedPerImage: number | null
  flowBalanceBefore: number | null
}

function transportConfigSignature(cfg?: ReferenceTransportConfig): string {
  if (!cfg) return 'default'
  return `${cfg.visualComplexity ?? ''}:${cfg.maxLongEdgePx ?? ''}:${cfg.optimizeThresholdBytes ?? ''}:${cfg.providerMaxBytes ?? ''}:${cfg.ffmpegQscale ?? ''}`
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
      atlasConcurrency?: FlowPilotHealthConcurrencyTelemetry | null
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
  /** Habilita upgrade automático 4K em testes (em produção é sempre ativo para toda referência gerada no Flow). */
  enableAuto4kUpgrade?: boolean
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
  /** Main-only final admission for one explicitly reviewed Atlas Neural reference. Never supplied by MCP or renderer. */
  neuralBeforeSubmit?: () => Promise<void>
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
  /** Quando true, exige ancestrais aprovados (humano/autônomo ou pilotQcAcceptance se habilitado). */
  requireApprovedUpstreams?: boolean
  /** Quando true junto com requireApprovedUpstreams, aceita ancestrais com pilotQcAcceptance válido (0 defeitos críticos). */
  allowPilotQcAcceptedUpstreams?: boolean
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
  private readonly enableAuto4kUpgrade: boolean
  private readonly scheduledRef4kKeys = new Set<string>()

  private readonly explicitSingerIdentityTraits?: Pick<SingerIdentityTraitsService, 'getTraits'>
  private runtimeSingerIdentityTraits?: Pick<SingerIdentityTraitsService, 'getTraits'>

  /** Injeta serviço de traços de identidade roteado pelo diretor de IA da produção. */
  setRuntimeSingerIdentityTraits(svc: Pick<SingerIdentityTraitsService, 'getTraits'> | undefined): void {
    this.runtimeSingerIdentityTraits = svc
  }

  private async resolveSingerIdentityTraits(
    profile: Parameters<SingerIdentityTraitsService['getTraits']>[0],
    director: ResolvedStageDirector,
  ): Promise<OfficialSingerIdentityTraits | null> {
    const svc =
      this.explicitSingerIdentityTraits ??
      this.runtimeSingerIdentityTraits ??
      (process.env.VITEST ? null : defaultSingerIdentityTraitsService)
    if (!svc) return null
    return svc.getTraits(profile, director).catch(() => null)
  }

  constructor(deps: FlowReferenceGenerationDeps = {}) {
    this.explicitSingerIdentityTraits = deps.singerIdentityTraits
    this.httpUrl = (deps.httpUrl || DEFAULT_FLOWPILOT_HTTP_URL).trim()
    this.pollIntervalMs = deps.pollIntervalMs ?? 1_200
    this.maxPollTimeoutMs = deps.maxPollTimeoutMs ?? 0
    this.verifyDomSelectorsOnStart = deps.verifyDomSelectorsOnStart ?? true
    this.enableAuto4kUpgrade = Boolean(deps.enableAuto4kUpgrade)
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
   * Reservado para compatibilidade de assinatura; verificações em cache evitam espera ociosa
   * e erros 409/job_running retornam FLOW_SESSION_BUSY (retryable_error) sem bloquear a fila.
   */
  private getPreflightScope(): string {
    return resolveFlowPreflightScope(this.httpUrl, this.provider, this.usesCustomProvider)
  }

  usesInjectedProvider(): boolean {
    return this.usesCustomProvider
  }

  getProvider(): NonNullable<FlowReferenceGenerationDeps['provider']> {
    return this.provider
  }

  /**
   * Reconciliação prévia somente-leitura contra `GET /jobs` e arquivos já baixados em disco para esta produção:
   * 1. Vincula entradas `reserved` / `uncertain_needs_reconciliation` sem `providerJobId` a jobs remotos do MESMO projeto Flow;
   * 2. Recupera automaticamente arquivos já baixados em entradas `committed` (ex.: após interrupção antes do grafo)
   *    vinculando-os ao grafo visual sem reenviar `POST /jobs`;
   * 3. Identifica jobs remotos concluídos ou ativos desta produção para retomada sem duplicação.
   */
  async reconcilePendingReferenceLedgerWithRemoteJobs(
    runId: string,
    ownerUserId: string,
  ): Promise<{
    checkedLedgerCount: number
    linkedMissingProviderJobIds: number
    relinkedOrphanedDiskFiles: number
    activeRemoteJobsCount: number
    completedRecoverableCount: number
    remoteReachable: boolean
  }> {
    const graphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)
    const run = aiStudioRepository.getRun(runId)
    const project = run ? projectRepository.get(run.projectId) : null
    const projectRootDir =
      project && run
        ? (project.projectFolderPath?.trim()
          ? path.resolve(project.projectFolderPath.trim())
          : buildDefaultAiStudioProjectDir(getUserDataPath(), project.id, project.name))
        : null

    const ledgerRows = aiStudioRepository.listCostLedgerByRun(runId)
    let relinkedOrphanedDiskFiles = 0

    // 1. Recuperação local (0 chamadas ao Flow): se uma entrada committed gravou `downloadedFiles` válidos em disco
    // mas o nó do grafo ainda não tem `currentLocalPath` (ex.: falha/pausa pós-download antes de atualizar o grafo),
    // vincula o arquivo já existente ao grafo imediatamente!
    if (graphRec && projectRootDir && run) {
      const committedWithFiles = ledgerRows
        .filter((e) => e.status === 'committed' && e.toolName === 'flow_generate_image' && e.referenceId)
        .sort((a, b) => Date.parse(b.updatedAt || b.createdAt) - Date.parse(a.updatedAt || a.createdAt))
      const relinkedRefs = new Set<string>()
      for (const entry of committedWithFiles) {
        const refId = entry.referenceId!
        if (relinkedRefs.has(refId)) continue
        const node = graphRec.graph.nodes[refId]
        if (!node) continue
        if (node.currentLocalPath && fs.existsSync(node.currentLocalPath)) continue
        const meta = (entry.metadata ?? {}) as Record<string, unknown>
        const dlFiles = Array.isArray(meta.downloadedFiles)
          ? (meta.downloadedFiles as Array<{
              relativePath?: string
              sha256?: string
              fileSize?: number
              flowImageMetaId?: string
              remoteMediaId?: string | null
            }>)
          : []
        const firstDl = dlFiles[0]
        if (!firstDl?.relativePath) continue
        let absCandidate: string
        try {
          absCandidate = resolveSafeProjectPath(projectRootDir, firstDl.relativePath)
        } catch {
          continue
        }
        if (!fs.existsSync(absCandidate)) continue
        try {
          const buf = fs.readFileSync(absCandidate)
          const check = validateDownloadedMediaBuffer(buf, undefined, 'image')
          if (!check.valid) continue
          const sha256 = firstDl.sha256 || crypto.createHash('sha256').update(buf).digest('hex')
          await withSerializedDbMutation(() => {
            const freshRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)
            if (!freshRec) return
            const freshNode = freshRec.graph.nodes[refId]
            if (!freshNode || (freshNode.currentLocalPath && fs.existsSync(freshNode.currentLocalPath))) return
            const reg = flowImagesRegistry.registerImage({
              projectId: run.projectId,
              localPath: absCandidate,
              name: `${freshNode.label} · v${freshNode.currentVersion + 1}`,
              tagKey: freshNode.bracketTag ? freshNode.bracketTag.replace(/^\[|\]$/g, '') : refId,
              type: inferFlowRefTypeForNode(freshNode.nodeKind),
              origin: 'video_generated',
              approvalStatus: 'pending',
              reusable: false,
            })
            const updated = recordGeneratedReferenceInGraph(freshRec.graph, {
              refId,
              localPath: absCandidate,
              relativePath: toProjectRelativePath(projectRootDir, absCandidate),
              sha256,
              fileSize: buf.length,
              mimeType: check.mimeType,
              flowImageMetaId: firstDl.flowImageMetaId || reg.id,
              externalJobId: entry.providerJobId || undefined,
              flowProjectId:
                (typeof meta.flowProjectId === 'string' && meta.flowProjectId.trim()) ||
                freshRec.flowProjectId ||
                null,
              modelUsed: typeof meta.model === 'string' ? meta.model : run.imageModel || null,
              promptUsed: freshNode.plannedPrompt || '',
              creditsUsed: entry.actualCredits ?? 0,
              sourceOrigins: [],
            })
            aiStudioRepository.saveVisualDependencyGraph({
              ownerUserId,
              projectId: run.projectId,
              runId,
              graph: updated.nextGraph,
              flowProjectId: freshRec.flowProjectId,
              flowProjectTitle: freshRec.flowProjectTitle,
            })
          })
          relinkedRefs.add(refId)
          relinkedOrphanedDiskFiles += 1
          sharedFlowStageTimings.patchLatest(runId, 'reference', refId, {
            reconciliationDecision: 'reused_saved_in_atlas',
          })
          logger.info('ai_studio.flow_pipeline.reconciliation_decision', {
            runId,
            targetKind: 'reference',
            targetId: refId,
            decision: 'reused_saved_in_atlas',
            reason: 'Arquivo já baixado encontrado no ledger committed e revinculado ao grafo sem regenerar.',
            providerJobId: entry.providerJobId,
            localPath: absCandidate,
          })
        } catch {
          /* ignora arquivo corrompido; seguirá fluxo seguro */
        }
      }
    }

    const openEntries = ledgerRows.filter(
      (entry) =>
        (entry.status === 'reserved' || entry.status === 'uncertain_needs_reconciliation') &&
        entry.toolName === 'flow_generate_image' &&
        Boolean(entry.referenceId),
    )

    if (typeof this.provider.listJobs !== 'function') {
      return {
        checkedLedgerCount: openEntries.length,
        linkedMissingProviderJobIds: 0,
        relinkedOrphanedDiskFiles,
        activeRemoteJobsCount: 0,
        completedRecoverableCount: 0,
        remoteReachable: false,
      }
    }

    let remoteJobs: FlowProviderJobResult[] = []
    try {
      remoteJobs = await this.provider.listJobs({ limit: 80 })
    } catch {
      return {
        checkedLedgerCount: openEntries.length,
        linkedMissingProviderJobIds: 0,
        relinkedOrphanedDiskFiles,
        activeRemoteJobsCount: 0,
        completedRecoverableCount: 0,
        remoteReachable: false,
      }
    }

    const byId = new Map(remoteJobs.map((j) => [j.externalJobId, j]))
    const boundProjectId = graphRec?.flowProjectId?.trim()?.toLowerCase() || null
    const alreadyLinkedIds = new Set(
      ledgerRows
        .map((e) => e.providerJobId?.trim())
        .filter((id): id is string => Boolean(id)),
    )

    let linkedMissingProviderJobIds = 0
    let activeRemoteJobsCount = 0
    let completedRecoverableCount = 0

    for (const entry of openEntries) {
      let providerJobId = entry.providerJobId?.trim() || ''
      let matched = providerJobId ? byId.get(providerJobId) ?? null : null

      // Se perdeu providerJobId por erro de transporte após POST /jobs, reconcilia estritamente dentro do mesmo projeto Flow
      if (!matched && !providerJobId) {
        const entryMs = Date.parse(entry.createdAt)
        const candidate = remoteJobs.find((rj) => {
          if (alreadyLinkedIds.has(rj.externalJobId)) return false
          if (rj.requestType && rj.requestType !== 'image') return false
          const rjProj = (rj.flowProjectId || rj.resolvedFlowProjectId || '').trim().toLowerCase()
          if (boundProjectId && rjProj && rjProj !== boundProjectId) return false
          const tsRaw = rj.createdAt ?? rj.startedAt ?? ''
          const jobMs = tsRaw ? Date.parse(tsRaw) : NaN
          if (
            Number.isFinite(entryMs) &&
            Number.isFinite(jobMs) &&
            (jobMs < entryMs - 15_000 || jobMs > entryMs + 120_000)
          ) {
            return false
          }
          return true
        })
        if (candidate) {
          providerJobId = candidate.externalJobId
          matched = candidate
          alreadyLinkedIds.add(providerJobId)
          linkedMissingProviderJobIds += 1
          await withSerializedDbMutation(() => {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: entry.requestId,
              status: entry.status,
              providerJobId,
              metadataPatch: {
                reconciledMissingProviderJobIdAt: new Date().toISOString(),
                ...(candidate.flowProjectId ? { flowProjectId: candidate.flowProjectId } : {}),
              },
            })
          })
          logger.info('ai_studio.flow_pipeline.reconciliation_decision', {
            runId,
            targetKind: 'reference',
            targetId: entry.referenceId,
            decision: 'reconciled_existing_flow_job',
            reason: 'Job remoto sem providerJobId vinculado automaticamente via GET /jobs sem duplicação.',
            providerJobId,
            requestId: entry.requestId,
          })
        }
      }

      if (!matched) continue
      if (matched.status === 'queued' || matched.status === 'running') {
        activeRemoteJobsCount += 1
      } else if (matched.status === 'completed' && matched.assets && matched.assets.length > 0) {
        completedRecoverableCount += 1
      }
    }

    return {
      checkedLedgerCount: openEntries.length,
      linkedMissingProviderJobIds,
      relinkedOrphanedDiskFiles,
      activeRemoteJobsCount,
      completedRecoverableCount,
      remoteReachable: true,
    }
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

    // Opt-in Neural route is intentionally narrower than legacy generation. No replay/resume,
    // reference upload, automatic revision or implicit free-to-paid fallback. The caller revalidates
    // ownership and the exact reviewed plan again immediately before provider submission.
    if (input.neuralBeforeSubmit && (
      input.expectedFreeOnly !== true || input.requireProviderQuotedCost !== true ||
      input.maxCreditsPerJob !== 0 || input.variants !== 1 || input.uploadRightsConsented !== false ||
      input.editExistingVersion === true || !input.imageModel?.trim() ||
      aiStudioRepository.getCostLedgerByRequestId(input.requestId)
    )) {
      throw new Error('NEURAL_REFERENCE_ADMISSION_DENIED')
    }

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
    const initialGraphRecord = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)
    if (!initialGraphRecord) {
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
    let graphRecord = initialGraphRecord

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
    const promptPrepStartedAt = Date.now()
    // Hierarquia de identidade: em toda referência que contém o cantor ou músicos oficiais, a CharacterSheet/BandSheet
    // oficial vem antes do look, da roupa e da composição (genérico para qualquer artista/banda).
    if (input.neuralBeforeSubmit && (!rawTargetNodePre || rawTargetNodePre.nodeKind !== 'primary_architecture' ||
        rawTargetNodePre.upstreamRefIds.length !== 0 || rawTargetNodePre.currentVersion !== 0 || rawTargetNodePre.status !== 'planned')) {
      throw new Error('NEURAL_REFERENCE_TARGET_CHANGED')
    }
    if (rawTargetNodePre && referenceNodeInvolvesSinger(rawTargetNodePre.nodeKind)) {
      const run = aiStudioRepository.getRun(input.runId)
      const director = resolveEffectiveStageDirector(run?.productionConfig, 'visual_bible')
      const traits = await this.resolveSingerIdentityTraits(selectedArtistProfilePre, director)
      prompt = applySingerIdentityLock(prompt, {
        stageName: selectedArtistProfilePre?.stageName || 'The singer',
        traits,
      })
    }
    if (
      rawTargetNodePre &&
      referenceNodeInvolvesMusician(rawTargetNodePre.nodeKind) &&
      (selectedArtistProfilePre?.bandMembers?.length ?? 0) > 0
    ) {
      const allMembers = selectedArtistProfilePre!.bandMembers
      const matchedMembers =
        rawTargetNodePre.nodeKind === 'musician_wardrobe'
          ? allMembers.filter(
              (m) =>
                rawTargetNodePre.label.toLowerCase().includes(m.name.toLowerCase()) ||
                rawTargetNodePre.refId.toLowerCase().includes(m.id.toLowerCase()),
            )
          : allMembers
      const membersToLock = matchedMembers.length > 0 ? matchedMembers : allMembers
      prompt = applyMusicianIdentityLock(prompt, {
        members: membersToLock.map((m) => ({
          name: m.name,
          musicalRole: m.musicalRole,
          officialInstrument: m.officialInstrument || m.instrument,
          physicalCharacteristics: m.physicalCharacteristics,
        })),
        bandLabel: `${selectedArtistProfilePre?.stageName || 'Artist'} band`,
      })
    }
    const refArtisticContext = buildRunPhotorealismContextForRef(input.runId, rawTargetNodePre?.label)
    prompt = applyGlobalImageRealismPolicy({
      prompt,
      artisticContext: refArtisticContext,
    }).prompt
    const promptPrepMs = Date.now() - promptPrepStartedAt
    sharedFlowStageTimings.record({
      runId: input.runId,
      targetKind: 'reference',
      targetId: refId,
      promptPrepMs,
    })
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
    // Re-lê o grafo fresco DENTRO da mutação serializada para nunca sobrescrever aprovações/edições concorrentes.
    const permSyncPreview = syncPermanentIdentityRootsInGraph(structuredClone(graphRecord.graph), selectedArtistProfilePre)
    if (input.neuralBeforeSubmit && permSyncPreview.changed) {
      // Do not silently repair or replace unrelated permanent identities in this narrow Neural action.
      throw new Error('NEURAL_REFERENCE_PERMANENT_IDENTITY_SYNC_REQUIRED')
    }
    if (permSyncPreview.changed) {
      const freshSaved = await withSerializedDbMutation(() => {
        const freshRec = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)
        if (!freshRec) return null
        const freshSync = syncPermanentIdentityRootsInGraph(freshRec.graph, selectedArtistProfilePre)
        if (freshSync.changed) {
          aiStudioRepository.saveVisualDependencyGraph({
            ownerUserId: input.ownerUserId,
            projectId: input.projectId,
            runId: input.runId,
            graph: freshRec.graph,
            flowProjectId: freshRec.flowProjectId,
            flowProjectTitle: freshRec.flowProjectTitle,
          })
        }
        return freshRec
      })
      if (freshSaved) {
        graphRecord = freshSaved
      } else {
        syncPermanentIdentityRootsInGraph(graphRecord.graph, selectedArtistProfilePre)
      }
    }

    const readiness = checkReferenceGenerationReadiness(
      graphRecord.graph,
      refId,
      (localPath) => fs.existsSync(localPath),
      {
        editExistingVersion: input.editExistingVersion,
        includeUpstreamIngredients: input.includeUpstreamIngredients,
        additionalApprovedRefIds: input.additionalApprovedIngredientRefIds,
        requireApprovedUpstreams: input.requireApprovedUpstreams,
        allowPilotQcAcceptedUpstreams: input.allowPilotQcAcceptedUpstreams,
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
      uploadCacheKey: string
      transportAudit: ReferenceTransportAuditRecord
    }
    const verifiedIngredients: VerifiedFlowIngredientItem[] = []
    const seenIngredientSha = new Set<string>()
    const preflightScope = this.getPreflightScope()
    const initialAccountIdForTransport = getObservedFlowAccountId(preflightScope)
    const initialFlowProjectIdForTransport =
      input.flowProjectIdOverride?.trim() || graphRecord.flowProjectId || null
    const transportCfgSig = transportConfigSignature(input.transportConfig)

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

      const uploadCacheKey = buildIngredientUploadCacheKey({
        sha256: diskInfo.sha256,
        refId: sel.refId,
        version: sel.version,
        flowProjectId: initialFlowProjectIdForTransport,
        accountId: initialAccountIdForTransport,
      })
      const cachedTransport = getCachedIngredientTransport<ReferenceTransportAuditRecord>(
        uploadCacheKey,
        transportCfgSig,
      )
      const transportAudit =
        cachedTransport &&
        cachedTransport.originalSha256 === diskInfo.sha256 &&
        fs.existsSync(cachedTransport.dispatchedToProvider.filePath)
          ? cachedTransport
          : await prepareAuditedReferenceTransport({
              sourceRefId: sel.refId,
              sourceNodeKind: normalizedNodeKind,
              canonicalPath: sel.localPath,
              expectedCanonicalSha256: diskInfo.sha256,
              projectRootDir,
              transportConfig: input.transportConfig,
            })
      setCachedIngredientTransport(uploadCacheKey, transportAudit, transportCfgSig)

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
        uploadCacheKey,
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
    let acceptUploadRightsResetDone = false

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

      // 4. Garantir FlowPilot ativo com hook de compatibilidade versionado (`selector-v5`/`v6`) em UMA única chamada /health
      const activeRevision = compatStore.getActiveRevision()
      let healthReport: Awaited<ReturnType<NonNullable<typeof this.provider.getHealth>>> | null = null
      let alreadyHealthy = false
      if (this.provider.getHealth) {
        try {
          healthReport = await this.provider.getHealth()
          alreadyHealthy = Boolean(healthReport?.ok)
        } catch {
          healthReport = null
          alreadyHealthy = false
        }
      } else {
        alreadyHealthy = await this.serviceManager.isHealthy(this.httpUrl, 5_000)
      }

      const hookVersionOutdated = Boolean(
        !this.usesCustomProvider &&
          healthReport &&
          typeof healthReport.atlasCompat?.hookVersion === 'string' &&
          healthReport.atlasCompat.hookVersion !== FLOWPILOT_COMPAT_HOOK_VERSION,
      )
      const instanceIsolation = resolveAtlasInstanceIsolation()
      if (
        alreadyHealthy &&
        instanceIsolation.allowLiveFlowPilotAutoStart &&
        !this.usesCustomServiceManager &&
        resolveSelectorCompatRegisterPath() &&
        ((healthReport
          ? healthReport.compatHeader !== activeRevision
          : !(await this.hasSelectorCompatActive())) ||
          hookVersionOutdated) &&
        this.serviceManager.stopService &&
        // Nunca derruba jobs de outra produção/perfil para trocar o hook de compatibilidade.
        (await isFlowPilotProvablyIdle(this.provider as unknown as FlowPilotJobListerLike))
      ) {
        const { token } = resolveFlowPilotToken()
        await this.serviceManager.stopService({ httpUrl: this.httpUrl, token }).catch(() => undefined)
        alreadyHealthy = false
        healthReport = null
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

      if (!healthReport && this.provider.getHealth) {
        try {
          healthReport = await this.provider.getHealth()
        } catch {
          healthReport = null
        }
      }
      observeFlowPilotInstance(preflightScope, {
        version: healthReport?.version ?? null,
        startedNow: ensureRes.started,
      })

      // Verifica compatibilidade estrutural pelo /health (0 chamadas extras)
      if (healthReport) {
        const structuralCompat = evaluateFlowPilotCompatibility({
          flowPilotVersion: healthReport.version,
          compatHeaderValue: healthReport.compatHeader ?? null,
          expectedRevision: activeRevision,
          compatDiagnostics: healthReport.atlasCompat ?? null,
          selftestReport: null,
        })
        if (!structuralCompat.compatible) {
          const errCode = structuralCompat.errorCode ?? 'FLOWPILOT_INCOMPATIBILITY_DETECTED'
          invalidateFlowPreflightForError(errCode, null, structuralCompat.message)
          compatStore.recordCheck({
            compatible: false,
            category: 'selector_incompatibility',
            failedChecks: structuralCompat.details.unmatchedRules,
            revision: activeRevision,
          })
          if (asyncJobId) {
            await this.asyncJobManager.failJob({
              jobId: asyncJobId,
              errorCode: errCode,
              errorMessage: structuralCompat.message,
            })
          }
          return {
            status: 'fatal_error',
            requestId: input.requestId,
            error: { code: errCode, message: structuralCompat.message },
            data: {
              compatibility: structuralCompat.details,
              persistentlyBlocked: Boolean(compatStore.isBlocked()),
            },
          }
        }
      }

      const persistedCompletedRemoteJob: FlowProviderJobResult | null =
        isReconcilingInFlightRequest &&
        existingLedgerForRequest?.metadata?.completedRemoteJob &&
        typeof existingLedgerForRequest.metadata.completedRemoteJob === 'object'
          ? (existingLedgerForRequest.metadata.completedRemoteJob as FlowProviderJobResult)
          : null
      const persistedRecoverableMediaIds: string[] = (() => {
        if (!isReconcilingInFlightRequest) return []
        const meta = (existingLedgerForRequest?.metadata ?? {}) as Record<string, unknown>
        const ids: string[] = []
        if (Array.isArray(meta.remoteMediaIds)) {
          for (const raw of meta.remoteMediaIds) {
            if (typeof raw === 'string' && raw.trim()) ids.push(raw.trim())
          }
        }
        if (typeof meta.remoteMediaId === 'string' && meta.remoteMediaId.trim()) {
          if (!ids.includes(meta.remoteMediaId.trim())) ids.push(meta.remoteMediaId.trim())
        }
        return ids
      })()
      const isPersistedDownloadRecovery = Boolean(
        isReconcilingInFlightRequest &&
        ((persistedCompletedRemoteJob?.status === 'completed' &&
          Array.isArray(persistedCompletedRemoteJob.assets) &&
          persistedCompletedRemoteJob.assets.length > 0) ||
          persistedRecoverableMediaIds.length > 0),
      )

      // 4.1 & 5. Verificação pré-geração com cache compartilhado (`flowPreflightCache`):
      // - O usuário escolhe os modelos; o Google controla os limites reais da conta.
      // - Sem bloqueios artificiais por divergência de catálogo/saldo ou custo desconhecido.
      const runForModality = aiStudioRepository.getRun(input.runId)
      const explicitRequestedModel =
        input.imageModel?.trim() ||
        runForModality?.productionConfig?.referenceImageModel?.trim() ||
        runForModality?.imageModel?.trim() ||
        ''
      const effectiveExpectedFreeOnly =
        input.expectedFreeOnly === true ||
        runForModality?.productionConfig?.flowModality === 'free_only'
      const requireQuotedCost =
        input.requireProviderQuotedCost === true || effectiveExpectedFreeOnly
      const preflightModelKey = `image:${explicitRequestedModel || 'default'}`

      const buildCurrentPreflightKeyInput = () => ({
        scope: preflightScope,
        namespace: 'reference_image',
        flowPilotVersion: healthReport?.version ?? null,
        compatRevision: activeRevision,
        accountId: getObservedFlowAccountId(preflightScope),
        modelId: preflightModelKey,
        expectedFreeOnly: effectiveExpectedFreeOnly,
      })

      const isValidRefPreflight = (
        p: RefPreflightCachedPayload | null | undefined,
      ): p is RefPreflightCachedPayload =>
        Boolean(p && typeof p.chosenModelId === 'string' && p.chosenModelId.trim().length > 0)

      let preflightCacheHit = false
      let preflightPayload: RefPreflightCachedPayload | null = null

      if (isPersistedDownloadRecovery) {
        const meta = (existingLedgerForRequest?.metadata ?? {}) as Record<string, unknown>
        preflightPayload = {
          flowPilotVersion: healthReport?.version ?? null,
          compatHeader: healthReport?.compatHeader ?? null,
          doctorSignedIn: true,
          accountId: getObservedFlowAccountId(preflightScope),
          providerMaxRefs: null,
          chosenModelId:
            (typeof meta.chosenModel === 'string' && meta.chosenModel.trim()) ||
            explicitRequestedModel ||
            DEFAULT_AI_STUDIO_IMAGE_MODEL,
          providerQuotedPerImage:
            typeof meta.providerQuotedPerImage === 'number' ? meta.providerQuotedPerImage : null,
          flowBalanceBefore:
            typeof meta.flowBalanceBefore === 'number' ? meta.flowBalanceBefore : null,
        }
      } else {
        const cachedEntry = getValidFlowPreflight<RefPreflightCachedPayload>(buildCurrentPreflightKeyInput())
        if (!input.neuralBeforeSubmit && cachedEntry && isValidRefPreflight(cachedEntry.payload)) {
          preflightCacheHit = true
          preflightPayload = cachedEntry.payload
        }
      }

      if (!preflightPayload) {
        type PreflightOutcome =
          | { ok: true; payload: RefPreflightCachedPayload; cacheHit: boolean }
          | { ok: false; envelope: ToolResultEnvelope }

        const outcome: PreflightOutcome = await withFlowPilotPreflightLock(async () => {
          // Double-checked locking: outro chamador concorrente pode ter acabado de popular o cache.
          const rechecked = getValidFlowPreflight<RefPreflightCachedPayload>(buildCurrentPreflightKeyInput())
          if (!input.neuralBeforeSubmit && rechecked && isValidRefPreflight(rechecked.payload)) {
            return { ok: true as const, payload: rechecked.payload, cacheHit: true }
          }

          const dedupeKey = buildFlowPreflightCacheKey(buildCurrentPreflightKeyInput()) + (input.neuralBeforeSubmit ? ':neural:' + input.requestId : '')
          return runDedupedFlowPreflight<PreflightOutcome>(dedupeKey, async () => {
            // 4.1A Selftest DOM (cacheado por versão + revisão em GATE)
            if (healthReport) {
              const shouldRunSelftest =
                !isReconcilingInFlightRequest &&
                Boolean(this.provider.runSelftest) &&
                (input.verifyDomSelectors ?? this.verifyDomSelectorsOnStart)
              let selftestReport: FlowPilotSelftestReport | null = null
              const selftestCacheKey = `${healthReport.version ?? 'unknown'}|${activeRevision ?? 'none'}`
              const selftestCachedPass = isFlowSelftestPassCached(selftestCacheKey)
              if (shouldRunSelftest && this.provider.runSelftest && !selftestCachedPass) {
                for (let attempt = 1; attempt <= 3; attempt += 1) {
                  try {
                    selftestReport = await this.provider.runSelftest()
                  } catch (stErr) {
                    if (isFlowSessionBusyError(stErr)) {
                      selftestReport = {
                        passed: false,
                        busyWithRunningJob: true,
                        checks: [],
                        message:
                          stErr instanceof Error
                            ? stErr.message
                            : 'Sessão do Google Flow ocupada executando outro job.',
                      }
                    } else {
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

              if (selftestReport) {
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
                const selftestLike = {
                  passed: selftestReport.passed,
                  checks: selftestReport.checks.map((c) => ({
                    name: c.name,
                    passed: c.passed,
                    detail: c.detail,
                  })),
                }
                const domClassification: FlowFailureClassification = classifyFlowSelftest(selftestLike)
                if (!isTransientOrBusyCompat) {
                  compatStore.recordCheck({
                    compatible: compatCheck.compatible,
                    category: compatCheck.compatible
                      ? 'none'
                      : domClassification.category !== 'none'
                        ? domClassification.category
                        : 'selector_incompatibility',
                    failedChecks: domClassification.failedChecks ?? compatCheck.details.unmatchedRules,
                    revision: activeRevision,
                  })
                }
                if (!compatCheck.compatible) {
                  // No FlowPilot multi-raia (maxConcurrency > 1), /selftest retorna 409 job_running enquanto
                  // outra produção mantém sua raia aberta — comportamento esperado e seguro se /health já validou o hook.
                  const multiLaneBusySelftestAllowed =
                    compatCheck.errorCode === 'FLOW_SESSION_BUSY' &&
                    (healthReport.atlasConcurrency?.maxConcurrency ?? 1) > 1
                  if (multiLaneBusySelftestAllowed) {
                    logger.info('ai_studio.flow_reference.selftest_deferred_multilane', {
                      runId: input.runId,
                      referenceId: refId,
                      maxConcurrency: healthReport.atlasConcurrency?.maxConcurrency ?? null,
                      activeLanes: healthReport.atlasConcurrency?.activeLanes ?? null,
                    })
                  } else if (isTransientOrBusyCompat) {
                    return {
                      ok: false as const,
                      envelope: {
                        status: 'retryable_error',
                        requestId: input.requestId,
                        error: {
                          code: compatCheck.errorCode!,
                          message: compatCheck.message,
                        },
                      },
                    }
                  } else {
                  const errCode = compatCheck.errorCode ?? 'FLOWPILOT_INCOMPATIBILITY_DETECTED'
                  invalidateFlowPreflightForError(errCode, null, compatCheck.message)
                  let briefPath: string | null = null
                  try {
                    const dir = path.join(compatStore.getDir(), 'diagnostics')
                    fs.mkdirSync(dir, { recursive: true })
                    briefPath = path.join(
                      dir,
                      `brief-${new Date().toISOString().replace(/[:.]/g, '-')}.md`,
                    )
                    fs.writeFileSync(
                      briefPath,
                      buildAntigravityCompatBrief({
                        generatedAtIso: new Date().toISOString(),
                        activeRevision,
                        classification: domClassification,
                        capabilityReport: buildFlowCapabilityReport(selftestLike, activeRevision),
                        selftestChecks: selftestLike.checks,
                      }),
                      'utf8',
                    )
                  } catch {
                    briefPath = null
                  }
                  return {
                    ok: false as const,
                    envelope: {
                      status: 'fatal_error',
                      requestId: input.requestId,
                      error: { code: errCode, message: compatCheck.message },
                      data: {
                        compatibility: compatCheck.details,
                        classification: domClassification,
                        capabilityReport: buildFlowCapabilityReport(selftestLike, activeRevision),
                        antigravityBriefPath: briefPath,
                        persistentlyBlocked: Boolean(compatStore.isBlocked()),
                      },
                    },
                  }
                  }
                }
              }
            }

            // 4.2 Doctor (tratando 409 / job_running como FLOW_SESSION_BUSY retryable, nunca EXECUTION_ERROR fatal)
            let doctor: {
              chromeRunning: boolean
              connected: boolean
              signedIn: boolean
              profileDir?: string | null
              message: string
              acceptUploadRights?: boolean
            }
            if (this.provider.runDoctor) {
              try {
                doctor = await this.provider.runDoctor()
              } catch (docErr) {
                if (isFlowSessionBusyError(docErr)) {
                  const busyMsg =
                    docErr instanceof Error
                      ? docErr.message
                      : 'Sessão do Google Flow ocupada executando outro job.'
                  return {
                    ok: false as const,
                    envelope: {
                      status: 'retryable_error',
                      requestId: input.requestId,
                      error: { code: 'FLOW_SESSION_BUSY', message: busyMsg },
                    },
                  }
                }
                const docMsg = docErr instanceof Error ? docErr.message : String(docErr)
                if (
                  (docErr instanceof Error && docErr.name === 'AbortError') ||
                  /operation was aborted|aborterror|timed?\s*out|control_op_timeout|fetch failed|econnrefused|econnreset/i.test(
                    docMsg,
                  )
                ) {
                  return {
                    ok: false as const,
                    envelope: {
                      status: 'retryable_error',
                      requestId: input.requestId,
                      error: {
                        code: 'FLOW_PREFLIGHT_TIMEOUT',
                        message: `Verificação prévia (/doctor) do FlowPilot expirou temporariamente: ${docMsg}`,
                      },
                    },
                  }
                }
                throw docErr
              }
            } else {
              doctor = {
                chromeRunning: true,
                connected: true,
                signedIn: true,
                profileDir: null,
                message: 'OK',
                acceptUploadRights: false,
              }
            }

            if (!doctor.connected || !doctor.signedIn) {
              const authMsg =
                doctor.message ||
                'Sessão do Google Flow não autenticada no perfil dedicado do FlowPilot.'
              invalidateFlowPreflightForError('FLOW_SESSION_NOT_AUTHENTICATED', 'signed_out', authMsg)
              return {
                ok: false as const,
                envelope: {
                  status: 'auth_expired',
                  requestId: input.requestId,
                  error: {
                    code: 'FLOW_SESSION_NOT_AUTHENTICATED',
                    message: authMsg,
                  },
                  data: { doctor },
                },
              }
            }

            // 5. Consultar recursos/modelos sem repetir /health nem 2º /doctor
            const capCall = this.provider.capabilities.bind(this.provider) as (opts: {
              forceRefresh?: boolean
              probeMode?: 'quick' | 'full'
              skipProjects?: boolean
              skipDoctor?: boolean
              knownHealth?: { ok: boolean; version: string | null } | null
            }) => ReturnType<FlowProvider['capabilities']>

            let caps: Awaited<ReturnType<FlowProvider['capabilities']>>
            try {
              caps = await capCall({
                forceRefresh: true,
                probeMode: 'full',
                skipDoctor: Boolean(this.provider.runDoctor),
                skipProjects: Boolean(initialFlowProjectIdForTransport),
                knownHealth: healthReport ?? undefined,
              })
              if (!caps.busyWithRunningJob && (caps.image.models?.length ?? 0) === 0) {
                caps = await capCall({
                  forceRefresh: true,
                  probeMode: 'quick',
                  skipProjects: Boolean(initialFlowProjectIdForTransport),
                  knownHealth: healthReport ?? undefined,
                })
              }
            } catch (capsErr) {
              if (isFlowSessionBusyError(capsErr)) {
                const busyMsg =
                  capsErr instanceof Error
                    ? capsErr.message
                    : 'Sessão do Google Flow ocupada consultando modelos.'
                return {
                  ok: false as const,
                  envelope: {
                    status: 'retryable_error',
                    requestId: input.requestId,
                    error: { code: 'FLOW_SESSION_BUSY', message: busyMsg },
                  },
                }
              }
              throw capsErr
            }

            const discoveredLiveImg = (caps.image.discoveredModels ?? []).filter(m => !input.neuralBeforeSubmit || m.discoveredFromProvider !== false)
            if (input.neuralBeforeSubmit && discoveredLiveImg.length === 0) {
              return {
                ok: false as const,
                envelope: { status: 'needs_approval', requestId: input.requestId,
                  error: { code: 'PROVIDER_COST_NOT_IDENTIFIED', message: 'Atlas Neural requires a current provider-discovered zero-credit image modality.' } },
              }
            }
            if (caps.busyWithRunningJob && discoveredLiveImg.length === 0) {
              return {
                ok: false as const,
                envelope: {
                  status: 'retryable_error',
                  requestId: input.requestId,
                  error: {
                    code: 'FLOW_SESSION_BUSY',
                    message:
                      'Sessão do Google Flow ocupada executando outro job (/models retornou job_running). Retentativa automática sem consumir tentativa.',
                  },
                },
              }
            }

            const creditsSnapshot =
              caps.credits?.flowBalance?.credits != null
                ? caps.credits
                : this.provider.getCredits
                  ? await this.provider.getCredits(true).catch(() => caps.credits)
                  : caps.credits
            const liveFlowBalance = creditsSnapshot?.flowBalance?.credits ?? null

            // Quando um modelo explícito foi solicitado, jamais validar contra modelos sintéticos de fallback
            // (`discoveredFromProvider === false`) — exigir modelos reais descobertos ao vivo ou informados pelo provedor.
            const liveDiscoveredImageModels =
              discoveredLiveImg.length > 0
                ? discoveredLiveImg
                : explicitRequestedModel
                  ? (caps.image.models ?? []).filter((m) => m.discoveredFromProvider !== false)
                  : (caps.image.models ?? [])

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
                invalidateFlowPreflightForError(strictRes.code, null, strictRes.message)
                return {
                  ok: false as const,
                  envelope: {
                    status:
                      strictRes.code === 'FREE_MODALITY_BECAME_PAID'
                        ? 'needs_approval'
                        : 'fatal_error',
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
                invalidateFlowPreflightForError('FLOW_IMAGE_MODEL_UNAVAILABLE', null, noModelMsg)
                return {
                  ok: false as const,
                  envelope: {
                    status: 'fatal_error',
                    requestId: input.requestId,
                    error: { code: 'FLOW_IMAGE_MODEL_UNAVAILABLE', message: noModelMsg },
                  },
                }
              }
            }

            let quotedPerImage: number | null = null
            if (chosenModelOption && typeof chosenModelOption.credits === 'number') {
              quotedPerImage = chosenModelOption.credits
            } else if (
              chosenModelOption &&
              chosenModelOption.credits &&
              typeof chosenModelOption.credits === 'object'
            ) {
              const vals = Object.values(chosenModelOption.credits).filter(
                (v): v is number => typeof v === 'number',
              )
              if (vals.length > 0) quotedPerImage = Math.max(...vals)
            }

            if (
              requireQuotedCost &&
              !isReconcilingInFlightRequest &&
              (quotedPerImage == null || !Number.isFinite(quotedPerImage))
            ) {
              const unknownCostMsg = `Custo por imagem do modelo "${chosenModelOption?.id ?? input.imageModel ?? 'padrão'}" não pôde ser verificado no FlowPilot (custo desconhecido ≠ gratuito). Geração bloqueada sem reservar créditos nem clicar no Google Flow.`
              invalidateFlowPreflightForError('PROVIDER_COST_NOT_IDENTIFIED', null, unknownCostMsg)
              return {
                ok: false as const,
                envelope: {
                  status: 'fatal_error',
                  requestId: input.requestId,
                  error: { code: 'PROVIDER_COST_NOT_IDENTIFIED', message: unknownCostMsg },
                  data: {
                    availableImageModels: liveDiscoveredImageModels.map((m) => ({
                      id: m.id,
                      credits: m.credits ?? null,
                    })),
                  },
                },
              }
            }

            if (
              effectiveExpectedFreeOnly &&
              !isReconcilingInFlightRequest &&
              quotedPerImage != null &&
              quotedPerImage > 0
            ) {
              const becamePaidMsg = `A modalidade "${chosenModelOption?.id ?? input.imageModel ?? 'imagem'}" deixou de ser gratuita no Google Flow (custo atual: ${quotedPerImage} créditos/imagem) e a autorização atual não permite cobrança. Fila pausada sem consumir créditos.`
              invalidateFlowPreflightForError('FREE_MODALITY_BECAME_PAID', null, becamePaidMsg)
              return {
                ok: false as const,
                envelope: {
                  status: 'needs_approval',
                  requestId: input.requestId,
                  error: { code: 'FREE_MODALITY_BECAME_PAID', message: becamePaidMsg },
                  data: {
                    requestedModel: chosenModelOption?.id ?? input.imageModel ?? null,
                    quotedCredits: quotedPerImage,
                    noAutomaticFallbackApplied: true,
                  },
                },
              }
            }

            const detectedAccountId =
              extractFlowAccountIdentity(doctor, creditsSnapshot, caps) ??
              getObservedFlowAccountId(preflightScope)
            const resolvedVer = healthReport?.version ?? caps.flowPilotVersion ?? null
            observeFlowPilotInstance(preflightScope, {
              version: resolvedVer,
              accountId: detectedAccountId,
            })

            const payload: RefPreflightCachedPayload = {
              flowPilotVersion: resolvedVer,
              compatHeader: healthReport?.compatHeader ?? null,
              doctorSignedIn: Boolean(doctor.signedIn),
              accountId: detectedAccountId,
              providerMaxRefs:
                typeof caps.maxReferenceImages === 'number' && caps.maxReferenceImages > 0
                  ? caps.maxReferenceImages
                  : null,
              chosenModelId:
                chosenModelOption?.id ?? input.imageModel?.trim() ?? DEFAULT_AI_STUDIO_IMAGE_MODEL,
              providerQuotedPerImage: quotedPerImage,
              flowBalanceBefore: liveFlowBalance,
            }

            if (!isReconcilingInFlightRequest) {
              recordFlowPreflightSuccess(
                {
                  scope: preflightScope,
                  namespace: 'reference_image',
                  flowPilotVersion: resolvedVer,
                  compatRevision: activeRevision,
                  accountId: detectedAccountId,
                  modelId: preflightModelKey,
                  expectedFreeOnly: effectiveExpectedFreeOnly,
                },
                payload,
              )
            }

            return { ok: true as const, payload, cacheHit: false }
          })
        })

        if (!outcome.ok) {
          if (asyncJobId && outcome.envelope.error) {
            await this.asyncJobManager.failJob({
              jobId: asyncJobId,
              errorCode: outcome.envelope.error.code,
              errorMessage: outcome.envelope.error.message,
            })
          }
          return {
            ...outcome.envelope,
            requestId: input.requestId,
          }
        }
        preflightPayload = outcome.payload
        preflightCacheHit = outcome.cacheHit
      }

      const resolvedFlowPilotVersion =
        healthReport?.version ?? preflightPayload.flowPilotVersion ?? null
      const observedAccountId = preflightPayload.accountId || getObservedFlowAccountId(preflightScope)
      const doctor = { signedIn: preflightPayload.doctorSignedIn }

      if (asyncJobId) {
        await this.asyncJobManager.recordCheckpoint({
          jobId: asyncJobId,
          status: 'running',
          checkpoint: 'flowpilot_session_verified',
          progressPercent: 28,
          stageLabel: `FlowPilot conectado e compatível (${resolvedFlowPilotVersion ?? '0.1.x'}${preflightCacheHit ? ' · cache' : ''})`,
        })
      }

      // Se o provedor declarar um teto menor de ingredientes (ex.: 4 ou 3), aplica por relevância SEM descartar identidade oficial silenciosamente
      const providerMaxRefs = preflightPayload.providerMaxRefs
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

      const priorFlowBalanceBefore =
        isReconcilingInFlightRequest &&
          typeof existingLedgerForRequest?.metadata?.flowBalanceBefore === 'number'
          ? existingLedgerForRequest.metadata.flowBalanceBefore
          : null
      const flowBalanceBefore = priorFlowBalanceBefore ?? preflightPayload.flowBalanceBefore
      const chosenModelId =
        preflightPayload.chosenModelId?.trim() ||
        explicitRequestedModel ||
        DEFAULT_AI_STUDIO_IMAGE_MODEL
      const providerQuotedPerImage = preflightPayload.providerQuotedPerImage

      const effectiveUnitReserve =
        providerQuotedPerImage != null
          ? providerQuotedPerImage
          : (input.fallbackCreditsPerImageIfUnquoted ?? 0)
      const reservedCreditsForJob = isReconcilingInFlightRequest
        ? (existingLedgerForRequest?.reservedCredits ?? Number((effectiveUnitReserve * variants).toFixed(4)))
        : Number((effectiveUnitReserve * variants).toFixed(4))

      // Saldo global é estritamente informativo (a conta pode ser compartilhada); nunca bloqueamos
      // localmente por comparação entre catálogo e saldo global — o próprio Google Flow valida a conta.

      // 6. Resolver projeto isolado do Google Flow (cria no 1º job e reutiliza nos seguintes)
      const getProjTitle = (p: { name?: string; title?: string }) =>
        (p.name || p.title || '').trim()

      const ledgerFlowProjectId =
        isReconcilingInFlightRequest &&
        typeof existingLedgerForRequest?.metadata?.flowProjectId === 'string' &&
        existingLedgerForRequest.metadata.flowProjectId.trim()
          ? existingLedgerForRequest.metadata.flowProjectId.trim()
          : null
      const expectedBoundFlowProjectId =
        input.flowProjectIdOverride?.trim() ||
        graphRecord.flowProjectId?.trim() ||
        ledgerFlowProjectId ||
        null
      let boundFlowProjectId = expectedBoundFlowProjectId
      const defaultFlowProjectPrefix =
        process.env.ATLAS_PILOT_ENVIRONMENT === 'dev_pilot'
          ? 'Atlas DEV PILOTO — '
          : 'Atlas AI Studio — '
      const desiredNewProjectTitle =
        input.flowNewProjectTitle?.trim() ||
        graphRecord.flowProjectTitle ||
        `${defaultFlowProjectPrefix}${project.name}`

      const projectsBeforeIds = new Set<string>()
      if (!boundFlowProjectId && !isPersistedDownloadRecovery && this.provider.listFlowProjects) {
        const existingProjects = await this.provider.listFlowProjects().catch(() => [])
        for (const p of existingProjects) {
          projectsBeforeIds.add(p.id)
          if (getProjTitle(p) === desiredNewProjectTitle && !boundFlowProjectId) {
            boundFlowProjectId = p.id
          }
        }
      }

      let externalJobId = ''
      let submissionResolvedFlowProjectId: string | null = null
      let recoveredFromCloudMedia = false
      let recoveredCloudMediaItems: FlowPilotMediaItem[] = []
      const pollStages: Array<{ atIso: string; status: string; stageLabel?: string }> = []
      let finalJob: Awaited<ReturnType<FlowProvider['getJob']>> | null = null
      let submittedAtIso: string | undefined = existingLedgerForRequest?.createdAt
      let flowCompletedAtIso: string | undefined
      let detectedAtIso: string | undefined
      let detectedAtMs: number | null = null
      let reconciliationDecision:
        | 'generated_new'
        | 'reconciled_existing_flow_job'
        | 'redownloaded_completed_job' = isPersistedDownloadRecovery
          ? 'redownloaded_completed_job'
          : isReconcilingInFlightRequest
            ? 'reconciled_existing_flow_job'
            : 'generated_new'

      const buildIngredientCacheMetadata = () =>
        verifiedIngredients.map((i) => ({
          refId: i.sourceRefId,
          version: i.version,
          sha256: i.sha256,
          flowProjectId: boundFlowProjectId,
          accountId: observedAccountId,
          uploadCacheKey: buildIngredientUploadCacheKey({
            sha256: i.sha256,
            refId: i.sourceRefId,
            version: i.version,
            flowProjectId: boundFlowProjectId,
            accountId: observedAccountId,
          }),
        }))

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

        // Recuperação direta de download falho anterior: resultado remoto já concluído e gravado no ledger!
        if (
          persistedCompletedRemoteJob &&
          persistedCompletedRemoteJob.status === 'completed' &&
          Array.isArray(persistedCompletedRemoteJob.assets) &&
          persistedCompletedRemoteJob.assets.length > 0
        ) {
          finalJob = persistedCompletedRemoteJob
          detectedAtMs = Date.now()
          detectedAtIso = new Date(detectedAtMs).toISOString()
          flowCompletedAtIso = finalJob.finishedAt ?? undefined
          reconciliationDecision = 'redownloaded_completed_job'
          pollStages.push({
            atIso: detectedAtIso,
            status: 'redownloading_persisted_completed_job',
            stageLabel: `Rebaixando mídia já concluída do job ${externalJobId} sem criar novo job`,
          })
        } else {
          const pollHardDeadline = Number.isFinite(FLOWPILOT_QUEUED_HARD_CAP_MS)
            ? Date.now() + FLOWPILOT_QUEUED_HARD_CAP_MS
            : Number.POSITIVE_INFINITY
          let pollDeadline =
            this.maxPollTimeoutMs > 0 && Number.isFinite(this.maxPollTimeoutMs)
              ? Date.now() + this.maxPollTimeoutMs
              : Number.POSITIVE_INFINITY
          let lastStageKey = ''
          let consecutivePollErrors = 0
          const maxConsecutivePollErrors = 8
          const pollRetryBaseMs = Math.min(1_000, Math.max(10, this.pollIntervalMs))
          const pollRetryMaxMs = this.pollIntervalMs <= 50 ? 200 : 15_000

          while (Date.now() < Math.min(pollDeadline, pollHardDeadline)) {
            renewFlowSessionLease('video_queue', 120_000)
            let jobState: FlowProviderJobResult
            try {
              jobState = await this.provider.getJob(externalJobId)
              consecutivePollErrors = 0
            } catch (pollErr) {
              const pMsg = pollErr instanceof Error ? pollErr.message : String(pollErr)
              const errKind = isTransientFlowPollOrDownloadError(pollErr)
              pollStages.push({
                atIso: new Date().toISOString(),
                status: 'poll_error',
                stageLabel: pMsg,
              })
              if (errKind.notFound || errKind.authError) {
                break
              }
              consecutivePollErrors += 1
              if (consecutivePollErrors >= maxConsecutivePollErrors) {
                logger.warn('ai_studio.flow_reference.reconcile_poll_retries_exhausted', {
                  runId: input.runId,
                  referenceId: refId,
                  externalJobId,
                  consecutivePollErrors,
                  error: pMsg,
                })
                break
              }
              const backoffMs = computeBoundedBackoffMs(consecutivePollErrors, pollRetryBaseMs, pollRetryMaxMs)
              await new Promise((r) => setTimeout(r, backoffMs))
              continue
            }
            // Na fila serial do FlowPilot (atrás de outra produção/perfil) o prazo de execução ainda não corre.
            if (jobState.status === 'queued' && Number.isFinite(pollDeadline)) {
              pollDeadline = Math.max(pollDeadline, Date.now() + this.maxPollTimeoutMs)
            }
            const isFlowPilotDownloading =
              jobState.providerRawStatus === 'downloading' ||
              jobState.stageLabel === 'Baixando mídia do Flow'
            const stageKey = `${jobState.status}:${jobState.providerRawStatus ?? ''}:${jobState.stageLabel ?? ''}`
            if (stageKey !== lastStageKey) {
              pollStages.push({
                atIso: new Date().toISOString(),
                status: isFlowPilotDownloading ? 'completed_in_flow' : jobState.status,
                stageLabel: jobState.stageLabel ?? undefined,
              })
              lastStageKey = stageKey
              if (asyncJobId && isFlowPilotDownloading) {
                await this.asyncJobManager.recordCheckpoint({
                  jobId: asyncJobId,
                  status: 'awaiting_provider',
                  checkpoint: 'completed_in_flow',
                  progressPercent: 78,
                  stageLabel: `Concluída no Flow — preparando download de ${refId}`,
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
              detectedAtMs = Date.now()
              detectedAtIso = new Date(detectedAtMs).toISOString()
              flowCompletedAtIso = jobState.finishedAt ?? undefined
              break
            }
            const nextPollDelayMs = isFlowPilotDownloading
              ? Math.min(this.pollIntervalMs, 350)
              : this.pollIntervalMs
            await new Promise((r) => setTimeout(r, nextPollDelayMs))
          }
        }

        // Recuperação baseada ESTRITAMENTE em evidência específica deste job (NUNCA por contagem `slice(0, variants)`!):
        // só recupera mídias cujo `mediaId` foi reportado explicitamente por `finalJob.assets`, pelos metadados
        // gravados no ledger deste exato `requestId`/`externalJobId`, ou pela mensagem de erro pós-submissão deste job.
        if (
          (!finalJob || finalJob.status !== 'completed' || !finalJob.assets?.length) &&
          this.provider.downloadExistingMedia
        ) {
          const allLedgerRows = aiStudioRepository.listCostLedgerByRun(input.runId)
          const claimedByOtherRequests = new Set<string>()
          for (const row of allLedgerRows) {
            if (row.requestId === input.requestId) continue
            if (row.status !== 'committed') continue
            const meta = (row.metadata ?? {}) as Record<string, unknown>
            if (typeof meta.remoteMediaId === 'string' && meta.remoteMediaId.trim()) {
              claimedByOtherRequests.add(meta.remoteMediaId.trim().toLowerCase())
            }
            if (Array.isArray(meta.remoteMediaIds)) {
              for (const rid of meta.remoteMediaIds) {
                if (typeof rid === 'string' && rid.trim()) {
                  claimedByOtherRequests.add(rid.trim().toLowerCase())
                }
              }
            }
            const dl = Array.isArray(meta.downloadedFiles)
              ? (meta.downloadedFiles as Array<{ remoteMediaId?: string }>)
              : []
            for (const item of dl) {
              if (item.remoteMediaId?.trim()) {
                claimedByOtherRequests.add(item.remoteMediaId.trim().toLowerCase())
              }
            }
          }

          const evidenceIds = new Set<string>()
          for (const a of finalJob?.assets ?? []) {
            const mid =
              (typeof a.metadata?.mediaId === 'string' && a.metadata.mediaId.trim()) ||
              (a.id && !a.id.includes(':') ? a.id.trim() : '')
            if (mid && !claimedByOtherRequests.has(mid.toLowerCase())) evidenceIds.add(mid)
          }
          for (const mid of persistedRecoverableMediaIds) {
            if (mid && !claimedByOtherRequests.has(mid.toLowerCase())) evidenceIds.add(mid)
          }
          for (const mid of extractMediaIdsFromText(finalJob?.errorMessage, boundFlowProjectId)) {
            if (mid && !claimedByOtherRequests.has(mid.toLowerCase())) evidenceIds.add(mid)
          }

          if (evidenceIds.size > 0) {
            const matchedItems: FlowPilotMediaItem[] = []
            if (boundFlowProjectId && this.provider.listProjectMedia) {
              const cloudMedia = await this.provider.listProjectMedia(boundFlowProjectId, 30).catch(() => [])
              const cloudById = new Map<string, FlowPilotMediaItem>()
              for (const m of cloudMedia) {
                const cid = ((m as { id?: string }).id || m.mediaId || '').trim()
                if (cid) cloudById.set(cid.toLowerCase(), m)
              }
              for (const eid of evidenceIds) {
                const found = cloudById.get(eid.toLowerCase())
                if (found) {
                  matchedItems.push(found)
                } else {
                  matchedItems.push({ mediaId: eid, id: eid, type: 'image' })
                }
              }
            } else {
              for (const eid of evidenceIds) {
                matchedItems.push({ mediaId: eid, id: eid, type: 'image' })
              }
            }

            if (matchedItems.length > 0) {
              recoveredFromCloudMedia = true
              recoveredCloudMediaItems = matchedItems
              pollStages.push({
                atIso: new Date().toISOString(),
                status: 'recovered_from_flow_project_media',
                stageLabel: `Recuperada(s) ${recoveredCloudMediaItems.length} imagem(ns) com mediaId confirmado para o job ${externalJobId}`,
              })
            }
          }
        }
      }

      // Se era reconciliação e não há mídia recuperada:
      // - Se o job remoto CONFIRMOU falha definitiva (não timeout/interrupção), libera a reserva;
      // - Caso contrário (evidência ausente sem confirmação de falha), mantém em `uncertain_needs_reconciliation`
      //   e retorna retryable `FLOW_REMOTE_RESULT_UNCERTAIN` sem reivindicar mídia arbitrária do projeto!
      if (
        isReconcilingInFlightRequest &&
        !recoveredFromCloudMedia &&
        (!finalJob || finalJob.status !== 'completed' || !finalJob.assets?.length)
      ) {
        const isInterruptedOrUncertain =
          !finalJob ||
          finalJob.status === 'queued' ||
          finalJob.status === 'running' ||
          finalJob.status === 'completed' ||
          isFlowTimeoutOrPostSubmitUncertainError(finalJob.errorCode, finalJob.errorMessage) ||
          /interrupted/i.test(`${finalJob.errorCode ?? ''} ${finalJob.errorMessage ?? ''}`)
        const confirmedFailure = Boolean(
          finalJob &&
          !isInterruptedOrUncertain &&
          (finalJob.status === 'failed' || finalJob.status === 'cancelled'),
        )

        if (!confirmedFailure) {
          const uncertainMsg = `Resultado remoto incerto para o job "${externalJobId}" (reconciliation pending): sem evidência de mediaId deste job e sem confirmação de falha definitiva. Reserva mantida sem reivindicar mídias arbitrárias do projeto.`
          await withSerializedDbMutation(
            () => {
              aiStudioRepository.updateCostLedgerEntryStatus({
                requestId: input.requestId,
                status: 'uncertain_needs_reconciliation',
                providerJobId: externalJobId,
                errorCode: 'FLOW_REMOTE_RESULT_UNCERTAIN',
                metadataPatch: {
                  reconciliationPending: true,
                  reconciliationSummary: 'reconciliation pending',
                  reconciledAt: new Date().toISOString(),
                  ...(boundFlowProjectId ? { flowProjectId: boundFlowProjectId } : {}),
                  ...(boundFlowProjectId ? { flowProjectUrl: buildFlowProjectUrl(boundFlowProjectId) } : {}),
                },
              })
            },
            { flush: 'immediate' },
          )
          if (asyncJobId) {
            await this.asyncJobManager.failJob({
              jobId: asyncJobId,
              errorCode: 'FLOW_REMOTE_RESULT_UNCERTAIN',
              errorMessage: uncertainMsg,
              recoverable: true,
              providerJobId: externalJobId,
            })
          }
          return {
            status: 'retryable_error',
            requestId: input.requestId,
            jobId: externalJobId,
            error: {
              code: 'FLOW_REMOTE_RESULT_UNCERTAIN',
              message: uncertainMsg,
            },
          }
        }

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
            message: `O job anterior "${externalJobId}" falhou definitivamente sem mídia gerada no projeto Flow (créditos cobrados pelo job: ${jobReportedBilled}). Reserva liberada com segurança.`,
          },
        }
      }

      if (!isReconcilingInFlightRequest) {
        // 7. Registra a operação atomicamente no ledger ANTES de POST /jobs com flush imediato em disco!
        const maxRemainingCredits = Math.max(20, Math.ceil(reservedCreditsForJob))
        const reservation = await reserveCostBeforeDispatch({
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
            chosenModel: chosenModelId || input.imageModel || 'flow_default_image_model',
            providerQuotedPerImage,
            flowBalanceBefore,
            flowProjectId: boundFlowProjectId,
            flowProjectUrl: buildFlowProjectUrl(boundFlowProjectId),
            accountId: observedAccountId,
            ingredientRefIds: verifiedIngredients.map((i) => i.sourceRefId),
            ingredientUploadCacheKeys: buildIngredientCacheMetadata(),
            transportAudits: verifiedIngredients.map((i) => ({
              ...i.transportAudit,
              uploadCacheKey: i.uploadCacheKey,
            })),
          },
          isMock: false,
          reservedCredits: reservedCreditsForJob,
          reservedUsd: 0,
          initialStatus: 'reserved',
        })
        if (!reservation.ok) {
          if (asyncJobId) {
            await this.asyncJobManager.failJob({
              jobId: asyncJobId,
              errorCode: reservation.error.code,
              errorMessage: reservation.error.message,
            })
          }
          return { status: 'retryable_error', requestId: input.requestId, error: reservation.error }
        }
        ledgerReserved = true

        if (asyncJobId) {
          await this.asyncJobManager.recordCheckpoint({
            jobId: asyncJobId,
            status: 'running',
            checkpoint: boundFlowProjectId ? 'submitting_to_flow' : 'creating_flow_project',
            progressPercent: 0,
            stageLabel: boundFlowProjectId
              ? `Enviando solicitação de ${refId} ao Google Flow`
              : `Criando projeto no Google Flow e enviando ${refId}`,
          })
        }

        // Antes de criar projeto remoto duplicado, verifica se já existe vínculo/projeto remoto com título exato
        if (!boundFlowProjectId && desiredNewProjectTitle && this.provider.listFlowProjects) {
          const recoveredBinding = await resolveOrRecoverFlowProjectBinding({
            runId: input.runId,
            projectId: input.projectId,
            ownerUserId: input.ownerUserId,
            expectedTitle: desiredNewProjectTitle,
            currentAccountId: observedAccountId,
            provider: this.provider,
          }).catch(() => null)
          if (recoveredBinding?.status === 'bound' && recoveredBinding.flowProjectId) {
            boundFlowProjectId = recoveredBinding.flowProjectId
          }
        }

        // 8. Submeter geração ao Google Flow via FlowPilot (FORA do lock de banco!)
        if (input.neuralBeforeSubmit) {
          // Check cost evidence from canonical preflight itself, not an estimate sent by the UI.
          // The normal FlowPilot request below also receives maxCreditsPerJob=0.
          if (!effectiveExpectedFreeOnly || providerQuotedPerImage !== 0 ||
              reservedCreditsForJob !== 0 || chosenModelId !== input.imageModel?.trim() ||
              verifiedIngredients.length !== 0 || variants !== 1) {
            throw new Error('NEURAL_REFERENCE_QUOTE_OR_INGREDIENTS_CHANGED')
          }
          await input.neuralBeforeSubmit()
        }
        const uploadSubmitStartedAt = Date.now()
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
              imageModel: chosenModelId || input.imageModel || '',
              priority: 'normal',
              imageVariants: variants,
              maxCreditsPerJob: effectiveExpectedFreeOnly
                ? 0
                : Math.min(
                    20,
                    maxRemainingCredits,
                    input.maxCreditsPerJob != null && input.maxCreditsPerJob >= 0
                      ? input.maxCreditsPerJob
                      : Number.POSITIVE_INFINITY,
                  ),
            },
          })
        } catch (submitErr) {
          const msg = submitErr instanceof Error ? submitErr.message : String(submitErr)
          const rawCode =
            submitErr && typeof submitErr === 'object' && typeof (submitErr as { code?: unknown }).code === 'string'
              ? String((submitErr as { code: string }).code)
              : null
          const isAmbiguousTimeout = /abort|timed?\s*out|timeout|econnreset|socket hang up/i.test(msg)
          if (isAmbiguousTimeout) {
            await withSerializedDbMutation(
              () => {
                aiStudioRepository.updateCostLedgerEntryStatus({
                  requestId: input.requestId,
                  status: 'uncertain_needs_reconciliation',
                  errorCode: 'SUBMIT_TRANSPORT_TIMEOUT',
                  metadataPatch: { submitError: msg },
                })
              },
              { flush: 'immediate' },
            )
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

          const cls = classifyFlowError({ providerErrorCode: rawCode, message: msg })
          let mappedCode = 'FLOWPILOT_SUBMIT_FAILED'
          let mappedStatus: ToolResultEnvelope['status'] = 'retryable_error'
          if (isFlowSessionBusyError(submitErr) || cls.category === 'session_busy') {
            mappedCode = 'FLOW_SESSION_BUSY'
            mappedStatus = 'retryable_error'
          } else if (cls.category === 'rate_limit') {
            mappedCode = 'FLOW_RATE_LIMITED'
            mappedStatus = 'retryable_error'
          } else if (cls.category === 'connection_failure') {
            mappedCode = 'FLOW_TRANSPORT_ERROR'
            mappedStatus = 'retryable_error'
          } else if (cls.category === 'temporarily_unavailable') {
            mappedCode = 'FLOWPILOT_SERVICE_UNAVAILABLE'
            mappedStatus = 'retryable_error'
          } else if (cls.category === 'auth_error') {
            mappedCode = 'FLOW_SESSION_NOT_AUTHENTICATED'
            mappedStatus = 'auth_expired'
            invalidateFlowPreflightForError(mappedCode, rawCode, msg)
          } else if (cls.category === 'model_unavailable' && !isTransientFlowUiControlOptionError(msg)) {
            mappedCode = 'FLOW_IMAGE_MODEL_UNAVAILABLE'
            mappedStatus = 'fatal_error'
            invalidateFlowPreflightForError(mappedCode, rawCode, msg)
          } else if (isTransientFlowUiControlOptionError(msg)) {
            mappedCode = 'FLOW_GENERATION_FAILED'
            mappedStatus = 'retryable_error'
          } else if (
            rawCode?.toLowerCase() === 'insufficient_credits' ||
            rawCode?.toLowerCase() === 'insufficient_balance' ||
            /insufficient credits|not enough credits|out of credits|saldo insuficiente|sem cr[eé]ditos/i.test(msg)
          ) {
            mappedCode = 'FLOW_INSUFFICIENT_CREDITS'
            mappedStatus = 'fatal_error'
            invalidateFlowPreflightForError(mappedCode, rawCode, msg)
          } else if (
            rawCode?.toLowerCase() === 'plan_benefit_exhausted' ||
            /plan benefit exhausted|benefit exhausted|benef[ií]cio do plano esgotado/i.test(msg)
          ) {
            mappedCode = 'FLOW_PLAN_BENEFIT_EXHAUSTED'
            mappedStatus = 'fatal_error'
            invalidateFlowPreflightForError(mappedCode, rawCode, msg)
          } else if (rawCode?.toLowerCase() === 'credits_over_job_limit') {
            mappedCode = 'CREDITS_OVER_JOB_LIMIT'
            mappedStatus = 'fatal_error'
            invalidateFlowPreflightCache('error:CREDITS_OVER_JOB_LIMIT')
          }

          await withSerializedDbMutation(() => {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: input.requestId,
              status: 'released',
              actualCredits: 0,
              actualUsd: 0,
              generatedImagesCount: 0,
              errorCode: mappedCode === 'FLOWPILOT_SUBMIT_FAILED' ? 'SUBMIT_REJECTED_BEFORE_EXECUTION' : mappedCode,
              metadataPatch: { submitError: msg, providerErrorCode: rawCode },
            })
          })
          if (asyncJobId) {
            await this.asyncJobManager.failJob({
              jobId: asyncJobId,
              errorCode: mappedCode,
              errorMessage: msg,
            })
          }
          return {
            status: mappedStatus,
            requestId: input.requestId,
            error: {
              code: mappedCode,
              message: msg,
            },
          }
        }

        externalJobId = submission.externalJobId
        submittedAtIso = submission.acceptedAt || new Date().toISOString()
        submissionResolvedFlowProjectId = submission.resolvedFlowProjectId?.trim() || null
        if (submissionResolvedFlowProjectId || boundFlowProjectId) {
          recordCanonicalFlowProjectBinding({
            runId: input.runId,
            projectId: input.projectId,
            flowProjectId: submissionResolvedFlowProjectId || boundFlowProjectId,
            flowProjectTitle: submission.resolvedFlowProjectTitle ?? desiredNewProjectTitle ?? null,
            accountId: observedAccountId,
            jobId: externalJobId,
            reason: 'reference_job_submitted',
          })
        }
        await withSerializedDbMutation(
          () => {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: input.requestId,
              status: 'reserved',
              providerJobId: externalJobId,
              metadataPatch: {
                ...(submissionResolvedFlowProjectId
                  ? {
                      flowProjectId: submissionResolvedFlowProjectId,
                      flowProjectUrl: buildFlowProjectUrl(submissionResolvedFlowProjectId),
                    }
                  : {}),
                ...(submission.resolvedFlowProjectTitle
                  ? { flowProjectTitle: submission.resolvedFlowProjectTitle }
                  : {}),
              },
            })
          },
          { flush: 'immediate' },
        )

        if (asyncJobId) {
          const initialAcceptedRunning = submission.status === 'running'
          await this.asyncJobManager.recordCheckpoint({
            jobId: asyncJobId,
            status: 'awaiting_provider',
            checkpoint: initialAcceptedRunning ? 'provider_stage:running' : 'accepted_by_flow',
            progressPercent: 0,
            stageLabel: initialAcceptedRunning
              ? `Gerando no Google Flow (job ${externalJobId})`
              : !boundFlowProjectId && !submissionResolvedFlowProjectId
                ? `Solicitação aceita — aguardando vaga na fila para criar projeto no Flow (job ${externalJobId})`
                : `Solicitação aceita pelo Flow — aguardando vaga na fila (job ${externalJobId})`,
            providerJobId: externalJobId,
          })
        }

        // 9. Monitorar progresso até conclusão com tolerância a falhas transitórias de polling
        // (FORA do lock de banco — 0ms de bloqueio da UI/Broker!)
        sharedFlowStageTimings.patchLatest(input.runId, 'reference', refId, {
          uploadMs: Date.now() - uploadSubmitStartedAt,
          timestamps: { submittedAt: submittedAtIso },
        })
        const remoteGenStartedAt = Date.now()
        const pollHardDeadline = Number.isFinite(FLOWPILOT_QUEUED_HARD_CAP_MS)
          ? Date.now() + FLOWPILOT_QUEUED_HARD_CAP_MS
          : Number.POSITIVE_INFINITY
        let pollDeadline =
          this.maxPollTimeoutMs > 0 && Number.isFinite(this.maxPollTimeoutMs)
            ? Date.now() + this.maxPollTimeoutMs
            : Number.POSITIVE_INFINITY
        let lastStageKey = ''
        let consecutivePollErrors = 0
        let queuedPollCount = 0
        let stagnantQueueDetectedReason: string | null = null
        const maxConsecutivePollErrors = 8
        const pollRetryBaseMs = Math.min(1_000, Math.max(10, this.pollIntervalMs))
        const pollRetryMaxMs = this.pollIntervalMs <= 50 ? 200 : 15_000

        while (Date.now() < Math.min(pollDeadline, pollHardDeadline)) {
          renewFlowSessionLease('video_queue', 120_000)
          let jobState: FlowProviderJobResult
          try {
            jobState = await this.provider.getJob(externalJobId)
            consecutivePollErrors = 0
          } catch (pollErr) {
            const pMsg = pollErr instanceof Error ? pollErr.message : String(pollErr)
            const errKind = isTransientFlowPollOrDownloadError(pollErr)
            pollStages.push({
              atIso: new Date().toISOString(),
              status: 'poll_error',
              stageLabel: pMsg,
            })
            if (errKind.notFound) {
              // Job realmente inexistente no provedor -> segue para falha controlada sem aguardar timeout
              finalJob = {
                externalJobId,
                status: 'failed',
                errorCode: 'job_not_found',
                errorMessage: pMsg,
              }
              break
            }
            if (errKind.authError) {
              finalJob = {
                externalJobId,
                status: 'failed',
                errorCode: 'signed_out',
                errorMessage: pMsg,
              }
              break
            }
            consecutivePollErrors += 1
            if (asyncJobId) {
              await this.asyncJobManager
                .recordCheckpoint({
                  jobId: asyncJobId,
                  status: 'reconciling',
                  checkpoint: 'recovering_connection',
                  progressPercent: 0,
                  stageLabel: `Recuperando conexão com o Google Flow (tentativa ${consecutivePollErrors}/${maxConsecutivePollErrors})`,
                  providerJobId: externalJobId,
                })
                .catch(() => undefined)
            }
            logger.warn('ai_studio.flow_reference.transient_poll_error', {
              runId: input.runId,
              referenceId: refId,
              externalJobId,
              consecutivePollErrors,
              maxConsecutivePollErrors,
              error: pMsg,
            })
            if (consecutivePollErrors >= maxConsecutivePollErrors) {
              break
            }
            const backoffMs = computeBoundedBackoffMs(consecutivePollErrors, pollRetryBaseMs, pollRetryMaxMs)
            await new Promise((r) => setTimeout(r, backoffMs))
            continue
          }

          // Na fila do FlowPilot: não inventa "Gerando no Flow" e verifica se a cabeça da fila estagnou
          // (em vez de estender o prazo cegamente por 3 horas).
          if (jobState.status === 'queued') {
            queuedPollCount += 1
            const queuedAgeMs = Date.now() - remoteGenStartedAt
            const checkHealthForStagnation =
              typeof this.provider.getHealth === 'function' &&
              (queuedPollCount === 1 || queuedPollCount % 10 === 0) &&
              queuedAgeMs >= Math.min(this.maxPollTimeoutMs, 60_000)
            if (checkHealthForStagnation) {
              const health = await this.provider.getHealth!().catch(() => null)
              const stagnantHead = health?.atlasConcurrency?.activeJobs?.find((aj) => aj.stagnant)
              if (stagnantHead) {
                stagnantQueueDetectedReason = `Fila global do FlowPilot bloqueada por job estagnado (${stagnantHead.id}, ${Math.round(stagnantHead.elapsedMs / 60_000)} min).`
                break
              }
            }
            if (Number.isFinite(pollDeadline)) {
              pollDeadline = Math.max(pollDeadline, Date.now() + this.maxPollTimeoutMs)
            }
          } else {
            queuedPollCount = 0
          }
          const isFlowPilotDownloading =
            jobState.providerRawStatus === 'downloading' ||
            jobState.stageLabel === 'Baixando mídia do Flow'
          const stageKey = `${jobState.status}:${jobState.providerRawStatus ?? ''}:${jobState.stageLabel ?? ''}`
          if (stageKey !== lastStageKey) {
            pollStages.push({
              atIso: new Date().toISOString(),
              status: isFlowPilotDownloading ? 'completed_in_flow' : jobState.status,
              stageLabel: jobState.stageLabel ?? undefined,
            })
            lastStageKey = stageKey
            if (asyncJobId && jobState.status !== 'completed') {
              const isQueued = jobState.status === 'queued'
              const isConfirmedRunning = jobState.status === 'running' && !isFlowPilotDownloading
              await this.asyncJobManager.recordCheckpoint({
                jobId: asyncJobId,
                status: 'awaiting_provider',
                checkpoint: isFlowPilotDownloading
                  ? 'completed_in_flow'
                  : isQueued
                    ? 'provider_stage:queued'
                    : isConfirmedRunning
                      ? 'provider_stage:running'
                      : `provider_stage:${jobState.status}`,
                progressPercent: 0,
                stageLabel: isFlowPilotDownloading
                  ? `Concluída no Flow — preparando download de ${refId}`
                  : isQueued
                    ? `Solicitação aceita pelo Flow — aguardando vaga na fila (${refId})`
                    : isConfirmedRunning
                      ? jobState.stageLabel || `Gerando no Google Flow (${refId})`
                      : jobState.stageLabel || `Aguardando resultado (${jobState.status})`,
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
            detectedAtMs = Date.now()
            detectedAtIso = new Date(detectedAtMs).toISOString()
            flowCompletedAtIso = jobState.finishedAt ?? undefined
            if (asyncJobId && jobState.status === 'completed') {
              await this.asyncJobManager.recordCheckpoint({
                jobId: asyncJobId,
                status: 'awaiting_provider',
                checkpoint: 'completed_in_flow',
                progressPercent: 0,
                stageLabel: `Concluída no Flow — iniciando download de ${refId}`,
                providerJobId: externalJobId,
              })
            }
            break
          }
          const nextPollDelayMs = isFlowPilotDownloading
            ? Math.min(this.pollIntervalMs, 350)
            : this.pollIntervalMs
          await new Promise((r) => setTimeout(r, nextPollDelayMs))
        }

        if (!finalJob && stagnantQueueDetectedReason) {
          // Job nunca saiu de `queued` (0 créditos gastos); tenta cancelar com segurança antes de liberar.
          const cancelledUnstarted =
            typeof this.provider.cancelJob === 'function'
              ? await this.provider.cancelJob(externalJobId).catch(() => false)
              : false
          await withSerializedDbMutation(
            () => {
              aiStudioRepository.updateCostLedgerEntryStatus({
                requestId: input.requestId,
                status: cancelledUnstarted ? 'released' : 'uncertain_needs_reconciliation',
                actualCredits: cancelledUnstarted ? 0 : null,
                providerJobId: externalJobId,
                errorCode: 'FLOW_QUEUE_HEAD_STAGNANT',
                metadataPatch: { stagnantQueueDetectedReason, cancelledUnstarted },
              })
            },
            { flush: 'immediate' },
          )
          if (asyncJobId) {
            await this.asyncJobManager.failJob({
              jobId: asyncJobId,
              errorCode: 'FLOW_QUEUE_HEAD_STAGNANT',
              errorMessage: stagnantQueueDetectedReason,
              recoverable: true,
              providerJobId: externalJobId,
            })
          }
          return {
            status: 'retryable_error',
            requestId: input.requestId,
            jobId: externalJobId,
            error: {
              code: 'FLOW_QUEUE_HEAD_STAGNANT',
              message: stagnantQueueDetectedReason,
            },
          }
        }

        if (!finalJob) {
          await withSerializedDbMutation(
            () => {
              aiStudioRepository.updateCostLedgerEntryStatus({
                requestId: input.requestId,
                status: 'uncertain_needs_reconciliation',
                providerJobId: externalJobId,
                errorCode: 'POLL_TIMEOUT',
              })
            },
            { flush: 'immediate' },
          )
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
        const providerStagePatch = mapProviderTimingsToStagePatch(settledJob.providerTimings)
        sharedFlowStageTimings.patchLatest(input.runId, 'reference', refId, {
          ...providerStagePatch,
          generationMs: providerStagePatch.generationMs ?? Date.now() - remoteGenStartedAt,
          ...(settledJob.status !== 'completed' ? { outcome: 'failed' } : {}),
        })
        if (settledJob.status !== 'completed' || !settledJob.assets || settledJob.assets.length === 0) {
          const rawProviderErrCode = (settledJob.errorCode ?? '').trim().toLowerCase()
          const errMessage =
            settledJob.errorMessage ||
            `O job externo "${externalJobId}" terminou com status "${settledJob.status}" sem imagens válidas.`
          const errorCls = classifyFlowError({
            providerErrorCode: settledJob.errorCode,
            message: settledJob.errorMessage,
          })

          // `generation_timeout` / erros pós-submissão incertos: NUNCA liberar nem reenviar sem reconciliação!
          if (
            rawProviderErrCode === 'generation_timeout' ||
            isFlowTimeoutOrPostSubmitUncertainError(settledJob.errorCode, settledJob.errorMessage) ||
            errorCls.requiresReconciliation
          ) {
            const timeoutProjectId =
              settledJob.flowProjectId?.trim() ||
              settledJob.resolvedFlowProjectId?.trim() ||
              boundFlowProjectId
            await withSerializedDbMutation(
              () => {
                aiStudioRepository.updateCostLedgerEntryStatus({
                  requestId: input.requestId,
                  status: 'uncertain_needs_reconciliation',
                  providerJobId: externalJobId,
                  errorCode: 'FLOWPILOT_POLL_TIMEOUT',
                  metadataPatch: {
                    providerErrorCode: settledJob.errorCode ?? null,
                    errorMessage: errMessage,
                    reconciliationPending: true,
                    ...(timeoutProjectId ? { flowProjectId: timeoutProjectId } : {}),
                    ...(timeoutProjectId ? { flowProjectUrl: buildFlowProjectUrl(timeoutProjectId) } : {}),
                  },
                })
              },
              { flush: 'immediate' },
            )
            if (asyncJobId) {
              await this.asyncJobManager.failJob({
                jobId: asyncJobId,
                errorCode: 'FLOWPILOT_POLL_TIMEOUT',
                errorMessage: errMessage,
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
                message: errMessage,
              },
            }
          }

          let mappedErrorCode = 'FLOW_GENERATION_FAILED'
          let mappedReturnStatus: ToolResultEnvelope['status'] = 'retryable_error'
          let ledgerErrorCode = 'PROVIDER_GENERATION_FAILED'

          if (rawProviderErrCode === 'rate_limited' || errorCls.category === 'rate_limit') {
            mappedErrorCode = 'FLOW_RATE_LIMITED'
            ledgerErrorCode = 'FLOW_RATE_LIMITED'
            mappedReturnStatus = 'retryable_error'
          } else if (rawProviderErrCode === 'credits_over_job_limit') {
            mappedErrorCode = 'CREDITS_OVER_JOB_LIMIT'
            ledgerErrorCode = 'CREDITS_OVER_JOB_LIMIT'
            mappedReturnStatus = 'fatal_error'
            invalidateFlowPreflightCache('error:CREDITS_OVER_JOB_LIMIT')
          } else if (
            (rawProviderErrCode === 'option_not_available' ||
              errorCls.category === 'model_unavailable') &&
            !isTransientFlowUiControlOptionError(settledJob.errorMessage ?? errMessage)
          ) {
            mappedErrorCode = 'FLOW_IMAGE_MODEL_UNAVAILABLE'
            ledgerErrorCode = 'FLOW_IMAGE_MODEL_UNAVAILABLE'
            mappedReturnStatus = 'fatal_error'
            invalidateFlowPreflightForError(mappedErrorCode, settledJob.errorCode, settledJob.errorMessage)
          } else if (isTransientFlowUiControlOptionError(settledJob.errorMessage ?? errMessage)) {
            mappedErrorCode = 'FLOW_GENERATION_FAILED'
            ledgerErrorCode = 'PROVIDER_GENERATION_FAILED'
            mappedReturnStatus = 'retryable_error'
          } else if (
            rawProviderErrCode === 'references_not_attached' ||
            errorCls.category === 'upload_failure'
          ) {
            mappedErrorCode = 'FLOW_INGREDIENTS_ATTACHMENT_FAILED'
            ledgerErrorCode = 'FLOW_INGREDIENTS_ATTACHMENT_FAILED'
            mappedReturnStatus = 'retryable_error'
          } else if (rawProviderErrCode === 'upload_rights_not_accepted') {
            mappedErrorCode = 'UPLOAD_RIGHTS_NOT_ACCEPTED'
            ledgerErrorCode = 'UPLOAD_RIGHTS_NOT_ACCEPTED'
            mappedReturnStatus = 'retryable_error'
          } else if (rawProviderErrCode === 'signed_out' || errorCls.category === 'auth_error') {
            mappedErrorCode = 'FLOW_SESSION_NOT_AUTHENTICATED'
            ledgerErrorCode = 'FLOW_SESSION_NOT_AUTHENTICATED'
            mappedReturnStatus = 'auth_expired'
            invalidateFlowPreflightForError(mappedErrorCode, settledJob.errorCode, settledJob.errorMessage)
          } else if (
            rawProviderErrCode === 'insufficient_credits' ||
            rawProviderErrCode === 'insufficient_balance' ||
            /insufficient credits|not enough credits|out of credits|saldo insuficiente|sem cr[eé]ditos/i.test(
              settledJob.errorMessage ?? '',
            )
          ) {
            mappedErrorCode = 'FLOW_INSUFFICIENT_CREDITS'
            ledgerErrorCode = 'FLOW_INSUFFICIENT_CREDITS'
            mappedReturnStatus = 'fatal_error'
            invalidateFlowPreflightForError(mappedErrorCode, settledJob.errorCode, settledJob.errorMessage)
          } else if (
            rawProviderErrCode === 'plan_benefit_exhausted' ||
            /plan benefit exhausted|benefit exhausted|benef[ií]cio do plano esgotado/i.test(
              settledJob.errorMessage ?? '',
            )
          ) {
            mappedErrorCode = 'FLOW_PLAN_BENEFIT_EXHAUSTED'
            ledgerErrorCode = 'FLOW_PLAN_BENEFIT_EXHAUSTED'
            mappedReturnStatus = 'fatal_error'
            invalidateFlowPreflightForError(mappedErrorCode, settledJob.errorCode, settledJob.errorMessage)
          } else if (errorCls.category === 'permanent_provider_restriction') {
            mappedErrorCode = 'FLOW_CONTENT_POLICY_BLOCKED'
            ledgerErrorCode = 'FLOW_CONTENT_POLICY_BLOCKED'
            mappedReturnStatus = 'fatal_error'
            invalidateFlowPreflightForError(mappedErrorCode, settledJob.errorCode, settledJob.errorMessage)
          } else {
            invalidateFlowPreflightForError(mappedErrorCode, settledJob.errorCode, settledJob.errorMessage)
          }

          await withSerializedDbMutation(() => {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: input.requestId,
              status: 'released',
              actualCredits: 0,
              actualUsd: 0,
              generatedImagesCount: 0,
              providerJobId: externalJobId,
              errorCode: ledgerErrorCode,
              metadataPatch: {
                providerErrorCode: settledJob.errorCode ?? null,
                errorMessage: settledJob.errorMessage ?? 'Sem assets retornados',
              },
            })
          })
          if (asyncJobId) {
            await this.asyncJobManager.failJob({
              jobId: asyncJobId,
              errorCode: mappedErrorCode,
              errorMessage: errMessage,
              providerJobId: externalJobId,
            })
          }
          return {
            status: mappedReturnStatus,
            requestId: input.requestId,
            jobId: externalJobId,
            error: {
              code: mappedErrorCode,
              message: errMessage,
            },
          }
        }
      }

      // 9.5 Isolamento entre produções: validar se o job concluiu no MESMO projeto Flow vinculado (FLOW_PROJECT_MISMATCH)
      const jobReportedProjectId =
        finalJob?.flowProjectId?.trim() ||
        finalJob?.resolvedFlowProjectId?.trim() ||
        submissionResolvedFlowProjectId ||
        null

      if (
        expectedBoundFlowProjectId &&
        jobReportedProjectId &&
        jobReportedProjectId.toLowerCase() !== expectedBoundFlowProjectId.toLowerCase()
      ) {
        const mismatchMsg = `Isolamento entre produções violado: a produção está vinculada ao projeto Flow "${expectedBoundFlowProjectId}", mas o job "${externalJobId}" reportou o projeto "${jobReportedProjectId}". Mídia rejeitada sem importação.`
        logger.error('ai_studio.flow_reference.project_mismatch', {
          runId: input.runId,
          projectId: input.projectId,
          referenceId: refId,
          requestId: input.requestId,
          externalJobId,
          expectedFlowProjectId: expectedBoundFlowProjectId,
          reportedFlowProjectId: jobReportedProjectId,
        })
        const billedOnMismatch =
          finalJob && typeof finalJob.creditsUsed === 'number' && finalJob.creditsUsed > 0
            ? finalJob.creditsUsed
            : 0
        await withSerializedDbMutation(
          () => {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: input.requestId,
              status: billedOnMismatch > 0 ? 'committed' : 'released',
              actualCredits: billedOnMismatch,
              actualUsd: 0,
              generatedImagesCount: 0,
              providerJobId: externalJobId,
              errorCode: 'FLOW_PROJECT_MISMATCH',
              metadataPatch: {
                expectedFlowProjectId: expectedBoundFlowProjectId,
                reportedFlowProjectId: jobReportedProjectId,
              },
            })
          },
          { flush: 'immediate' },
        )
        if (asyncJobId) {
          await this.asyncJobManager.failJob({
            jobId: asyncJobId,
            errorCode: 'FLOW_PROJECT_MISMATCH',
            errorMessage: mismatchMsg,
            providerJobId: externalJobId,
          })
        }
        return {
          status: 'fatal_error',
          requestId: input.requestId,
          jobId: externalJobId,
          error: {
            code: 'FLOW_PROJECT_MISMATCH',
            message: mismatchMsg,
          },
          data: {
            expectedFlowProjectId: expectedBoundFlowProjectId,
            reportedFlowProjectId: jobReportedProjectId,
          },
        }
      }

      // Descobrir e persistir o ID do projeto isolado recém-criado no Google Flow
      // NUNCA usar fallback `afterProjects[0]` — vincula SOMENTE por `job.flowProjectId`, título exato ou projeto recém-criado!
      if (!boundFlowProjectId && jobReportedProjectId) {
        boundFlowProjectId = jobReportedProjectId
      }
      if (!boundFlowProjectId && this.provider.listFlowProjects) {
        const afterProjects = await this.provider.listFlowProjects().catch(() => [])
        const exactByName = afterProjects.find((p) => getProjTitle(p) === desiredNewProjectTitle)
        const newlyCreated = afterProjects.find((p) => !projectsBeforeIds.has(p.id))
        boundFlowProjectId = exactByName?.id ?? newlyCreated?.id ?? null
        if (!boundFlowProjectId) {
          logger.warn('ai_studio.flow_reference.project_binding_unresolved', {
            runId: input.runId,
            projectId: input.projectId,
            referenceId: refId,
            externalJobId,
            desiredNewProjectTitle,
            visibleProjectCount: afterProjects.length,
          })
        }
      }
      const boundFlowProjectUrl = buildFlowProjectUrl(boundFlowProjectId)
      if (boundFlowProjectId) {
        recordCanonicalFlowProjectBinding({
          runId: input.runId,
          projectId: input.projectId,
          flowProjectId: boundFlowProjectId,
          flowProjectTitle: desiredNewProjectTitle ?? graphRecord.flowProjectTitle ?? null,
          accountId: observedAccountId,
          jobId: externalJobId,
          reason: 'reference_job_completed_or_discovered',
        })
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
      // Se o download ou integridade falhar após a geração remota concluir, preserva `providerJobId`,
      // `remoteMediaIds` e `completedRemoteJob` no ledger para re-download direto SEM criar novo POST /jobs!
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

      // IDs de mídia pertencentes EXCLUSIVAMENTE aos resultados deste job (para o fallback JPG nunca capturar mídia de outro job)
      const ownJobMediaIds = new Set<string>()
      for (const a of finalJob?.assets ?? []) {
        const mid =
          (typeof a.metadata?.mediaId === 'string' && a.metadata.mediaId.trim()) ||
          (a.id && !a.id.includes(':') ? a.id.trim() : '')
        if (mid) ownJobMediaIds.add(mid)
      }
      for (const m of recoveredCloudMediaItems) {
        const mid = ((m as { id?: string }).id || m.mediaId || '').trim()
        if (mid) ownJobMediaIds.add(mid)
      }

      const downloadStageStartedAt = Date.now()
      const downloadStartedAtIso = new Date(downloadStageStartedAt).toISOString()
      const downloadStartLagMs =
        detectedAtMs != null ? Math.max(0, downloadStageStartedAt - detectedAtMs) : undefined
      const flowCompletedMs = flowCompletedAtIso ? Date.parse(flowCompletedAtIso) : NaN
      const detectLagMs =
        detectedAtMs != null && Number.isFinite(flowCompletedMs)
          ? Math.max(0, detectedAtMs - flowCompletedMs)
          : undefined
      sharedFlowStageTimings.patchLatest(input.runId, 'reference', refId, {
        ...(detectLagMs != null ? { detectLagMs } : {}),
        ...(downloadStartLagMs != null ? { downloadStartLagMs } : {}),
        timestamps: {
          ...(flowCompletedAtIso ? { flowCompletedAt: flowCompletedAtIso } : {}),
          ...(detectedAtIso ? { detectedAt: detectedAtIso } : {}),
          downloadStartedAt: downloadStartedAtIso,
        },
      })

      const uploadedIngredientShas = new Set<string>(
        verifiedIngredients.flatMap((ing) =>
          [ing.sha256, ing.uploadTransportSha256].filter((h): h is string => Boolean(h)),
        ),
      )
      const downloadRetryBaseMs = this.pollIntervalMs <= 50 ? 15 : 1_000
      const downloadRetryMaxMs = this.pollIntervalMs <= 50 ? 60 : 6_000
      let downloadOnlyFinishedAtMs = downloadStageStartedAt
      let savedToAtlasAtMs = downloadStageStartedAt

      try {
        for (let i = 0; i < totalDownloadItems; i += 1) {
          const suffix = totalDownloadItems > 1 ? `_var${i + 1}` : ''
          let dlInfo: FlowDownloadedAssetInfo
          let remoteMediaId: string | null = null
          let itemModelUsed: string | null =
            (typeof existingLedgerForRequest?.metadata?.chosenModel === 'string'
              ? existingLedgerForRequest.metadata.chosenModel
              : null) ??
            chosenModelId ??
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
              'original',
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
            remoteMediaId =
              typeof assetRef.metadata?.mediaId === 'string' && assetRef.metadata.mediaId.trim()
                ? assetRef.metadata.mediaId.trim()
                : assetRef.id

            // Retentativas locais de download com backoff (sem jamais criar novo POST /jobs!)
            let lastDlErr: unknown = null
            let downloadedOk: FlowDownloadedAssetInfo | null = null
            for (let dlAttempt = 1; dlAttempt <= 3; dlAttempt += 1) {
              try {
                downloadedOk = await this.provider.downloadAsset(assetRef, absTarget)
                lastDlErr = null
                break
              } catch (primaryDlErr) {
                lastDlErr = primaryDlErr
                if (
                  remoteMediaId &&
                  !remoteMediaId.includes(':') &&
                  this.provider.downloadExistingMedia &&
                  (isReconcilingInFlightRequest || dlAttempt >= 2)
                ) {
                  try {
                    downloadedOk = await this.provider.downloadExistingMedia(
                      remoteMediaId,
                      boundFlowProjectId ?? undefined,
                      absTarget,
                      'original',
                    )
                    lastDlErr = null
                    break
                  } catch (existingDlErr) {
                    lastDlErr = existingDlErr
                  }
                }
                if (dlAttempt < 3) {
                  const waitMs = computeBoundedBackoffMs(dlAttempt, downloadRetryBaseMs, downloadRetryMaxMs)
                  logger.warn('ai_studio.flow_reference.download_retry', {
                    runId: input.runId,
                    referenceId: refId,
                    externalJobId,
                    dlAttempt,
                    waitMs,
                    error: lastDlErr instanceof Error ? lastDlErr.message : String(lastDlErr),
                  })
                  await new Promise((r) => setTimeout(r, waitMs))
                }
              }
            }
            if (!downloadedOk) {
              throw lastDlErr ?? new Error('Falha no download da imagem gerada.')
            }
            dlInfo = downloadedOk

            if (typeof finalJob?.modelUsed === 'string' && finalJob.modelUsed.trim()) {
              itemModelUsed = finalJob.modelUsed.trim()
            } else if (typeof assetRef.metadata?.modelUsed === 'string' && assetRef.metadata.modelUsed.trim()) {
              itemModelUsed = assetRef.metadata.modelUsed.trim()
            }

            // Pré-inspeção local em <5ms (SHA-256 + dimensões): NUNCA bloquear 13s–60s em `GET /media`
            // quando o arquivo baixado NÃO coincide com nenhum ingrediente enviado e o job só possui 1 mídia!
            const preBuf = await fs.promises.readFile(dlInfo.filePath)
            const preSha = crypto.createHash('sha256').update(preBuf).digest('hex')
            const preDims = extractImageDimensions(preBuf)
            const downloadedMatchesUploadedIngredient = uploadedIngredientShas.has(preSha)
            const smallMultiVariantJpegRace =
              ext !== '.png' &&
              ownJobMediaIds.size > 1 &&
              preDims.width != null &&
              preDims.height != null &&
              Math.max(preDims.width, preDims.height) <= 2560 &&
              preBuf.length <= 3_500_000

            if (
              (downloadedMatchesUploadedIngredient || smallMultiVariantJpegRace) &&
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
              const cloudItems = await this.provider
                .listProjectMedia(boundFlowProjectId, 8)
                .catch(() => [] as FlowPilotMediaItem[])
              const getItemId = (m: FlowPilotMediaItem) =>
                ((m as { id?: string }).id || m.mediaId || '').trim()
              const matchedReturned = cloudItems.find((m) => getItemId(m) === remoteMediaId)
              if (downloadedMatchesUploadedIngredient || !matchedReturned || isUploadTitle(matchedReturned.title)) {
                const realGenerated = cloudItems.find((m) => {
                  const cid = getItemId(m)
                  const mType = (
                    (m as { type?: string; kind?: string }).type ||
                    (m as { kind?: string }).kind ||
                    'image'
                  ).toLowerCase()
                  const belongsOrProvenSwap =
                    ownJobMediaIds.has(cid) || downloadedMatchesUploadedIngredient
                  return (
                    Boolean(cid) &&
                    cid !== remoteMediaId &&
                    belongsOrProvenSwap &&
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
                    'original',
                  )
                  if (pngAbsTarget !== dlInfo.filePath && fs.existsSync(dlInfo.filePath)) {
                    await fs.promises.unlink(dlInfo.filePath).catch(() => undefined)
                  }
                  dlInfo = pngDl
                  remoteMediaId = realId
                  recoveredFromCloudMedia = true
                }
              }
            }
          }

          downloadOnlyFinishedAtMs = Date.now()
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

          savedToAtlasAtMs = Date.now()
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
      } catch (downloadErr) {
        const dlMsg = downloadErr instanceof Error ? downloadErr.message : String(downloadErr)
        const remoteMediaIdsList = [...ownJobMediaIds]
        const persistedJobSnapshot: FlowProviderJobResult | null = finalJob
          ? {
              externalJobId,
              status: 'completed',
              creditsUsed: finalJob.creditsUsed ?? null,
              modelUsed: finalJob.modelUsed ?? chosenModelId ?? null,
              flowProjectId: boundFlowProjectId,
              assets: (finalJob.assets ?? []).map((a) => ({
                id: a.id,
                uri: a.uri,
                mimeType: a.mimeType,
                ...(a.fileName ? { fileName: a.fileName } : {}),
                ...(a.metadata ? { metadata: a.metadata } : {}),
              })),
            }
          : null
        await withSerializedDbMutation(
          () => {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: input.requestId,
              status: 'uncertain_needs_reconciliation',
              providerJobId: externalJobId,
              errorCode: 'FLOW_DOWNLOAD_FAILED',
              metadataPatch: {
                recoverableDownload: true,
                downloadFailedAt: new Date().toISOString(),
                downloadError: dlMsg,
                flowProjectId: boundFlowProjectId,
                flowProjectUrl: boundFlowProjectUrl,
                remoteMediaIds: remoteMediaIdsList,
                ...(remoteMediaIdsList[0] ? { remoteMediaId: remoteMediaIdsList[0] } : {}),
                ...(persistedJobSnapshot ? { completedRemoteJob: persistedJobSnapshot } : {}),
              },
            })
          },
          { flush: 'immediate' },
        )
        if (asyncJobId) {
          await this.asyncJobManager.failJob({
            jobId: asyncJobId,
            errorCode: 'FLOW_DOWNLOAD_FAILED',
            errorMessage: dlMsg,
            recoverable: true,
            providerJobId: externalJobId,
          })
        }
        return {
          status: 'retryable_error',
          requestId: input.requestId,
          jobId: externalJobId,
          error: {
            code: 'FLOW_DOWNLOAD_FAILED',
            message: `A geração remota "${externalJobId}" concluiu, mas o download/integridade local falhou (${dlMsg}). Resultado preservado para re-download sem criar novo job.`,
          },
          data: {
            externalJobId,
            flowProjectId: boundFlowProjectId,
            flowProjectUrl: boundFlowProjectUrl,
            remoteMediaIds: remoteMediaIdsList,
            recoverableDownload: true,
          },
        }
      }

      // 13. Consolidar monitoramento financeiro informativo:
      // - Diferencia rigorosamente: (1) consumo confirmado pelo provedor neste job (`jobReportedCredits`),
      //   (2) estimativa pelo catálogo (`estimatedCatalogCredits`) e (3) variação global da conta (`balanceDelta`).
      // - NUNCA atribui variação do saldo global (que pode incluir terceiros usando a conta) como gasto do Atlas!
      const jobReportedCredits =
        finalJob && typeof finalJob.creditsUsed === 'number' && Number.isFinite(finalJob.creditsUsed)
          ? finalJob.creditsUsed
          : null
      const creditsAfter =
        jobReportedCredits == null && this.provider.getCredits
          ? await this.provider.getCredits(false).catch(() => null)
          : null
      const balanceFromJobMeta =
        typeof finalJob?.assets?.[0]?.metadata?.flowBalanceAfter === 'number'
          ? (finalJob.assets[0].metadata.flowBalanceAfter as number)
          : null
      const flowBalanceAfter = creditsAfter?.flowBalance?.credits ?? balanceFromJobMeta ?? null
      const balanceDelta =
        flowBalanceBefore != null && flowBalanceAfter != null
          ? Math.max(0, flowBalanceBefore - flowBalanceAfter)
          : null

      const confirmedProviderCredits = jobReportedCredits
      const estimatedCatalogCredits =
        confirmedProviderCredits == null && providerQuotedPerImage != null
          ? Number((providerQuotedPerImage * downloadedRecords.length).toFixed(4))
          : null
      const creditAttribution: 'confirmed_provider' | 'estimated_catalog' | 'unknown' =
        confirmedProviderCredits != null
          ? 'confirmed_provider'
          : estimatedCatalogCredits != null
            ? 'estimated_catalog'
            : 'unknown'
      const attributedToJob = confirmedProviderCredits ?? estimatedCatalogCredits ?? 0
      const unattributedBalanceDelta =
        balanceDelta != null ? Number(Math.max(0, balanceDelta - attributedToJob).toFixed(4)) : 0

      if (unattributedBalanceDelta > 0) {
        logger.info('ai_studio.flow_reference.account_balance_drift_observed', {
          runId: input.runId,
          referenceId: refId,
          externalJobId,
          flowBalanceBefore,
          flowBalanceAfter,
          balanceDelta,
          unattributedBalanceDelta,
          confirmedProviderCredits,
          estimatedCatalogCredits,
          note: 'Variação externa no saldo global compartilhado observada — registrada apenas como telemetria sem atribuição ao Atlas e sem interromper a produção.',
        })
      }

      // Nunca atribuir `balanceDelta` (conta compartilhada) como gasto confirmado do Atlas!
      const actualCreditsConsumed = confirmedProviderCredits ?? estimatedCatalogCredits ?? 0

      const primaryImg = downloadedRecords[0]!
      const processingDurationMs = Date.now() - startedAtMs
      const becamePaidPost = Boolean(input.neuralBeforeSubmit) && effectiveExpectedFreeOnly && actualCreditsConsumed > 0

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

      // 14. PERSISTIR SEMPRE NO GRAFO E BANCO PRIMEIRO (mesmo se `FREE_MODALITY_BECAME_PAID` pausar o restante do lote):
      // uma imagem já gerada e baixada JAMAIS é descartada ou deixada órfã em disco!
      const downloadDurationMs = Math.max(0, downloadOnlyFinishedAtMs - downloadStageStartedAt)
      const saveToAtlasDurationMs = Math.max(0, savedToAtlasAtMs - downloadOnlyFinishedAtMs)
      const persistStageStartedAt = Date.now()
      const {
        updatedSummary,
        lineageUpdate,
        graphArtifact,
        persistedFlowProjectId,
        persistedFlowProjectTitle,
      } = await withSerializedDbMutation(
        () => {
          const freshGraphRecord =
            aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId) ?? graphRecord
          const effectiveFlowProjectId =
            boundFlowProjectId ?? freshGraphRecord.flowProjectId ?? null
          const effectiveFlowProjectTitle =
            freshGraphRecord.flowProjectTitle?.trim() || desiredNewProjectTitle
          const freshTargetNode = freshGraphRecord.graph.nodes[refId] ?? targetNode

          const nextLineageUpdate = recordGeneratedReferenceInGraph(freshGraphRecord.graph, {
            refId,
            localPath: primaryImg.localPath,
            relativePath: primaryImg.relativePath,
            sha256: primaryImg.sha256,
            fileSize: primaryImg.fileSize,
            mimeType: primaryImg.mimeType,
            flowImageMetaId: primaryImg.flowImageMetaId,
            externalJobId,
            flowProjectId: effectiveFlowProjectId,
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

          aiStudioRepository.saveVisualDependencyGraph({
            ownerUserId: input.ownerUserId,
            projectId: input.projectId,
            runId: input.runId,
            graph: nextLineageUpdate.nextGraph,
            flowProjectId: effectiveFlowProjectId,
            flowProjectTitle: effectiveFlowProjectTitle,
          })

          const nextGraphArtifact = writeAtomicJsonArtifact(
            projectRootDir,
            '04_Referencias',
            'DEPENDENCY_GRAPH_STATE.json',
            {
              projectId: input.projectId,
              runId: input.runId,
              flowProjectId: effectiveFlowProjectId,
              flowProjectTitle: effectiveFlowProjectTitle,
              flowProjectUrl: buildFlowProjectUrl(effectiveFlowProjectId),
              savedAt: new Date().toISOString(),
              graph: nextLineageUpdate.nextGraph,
            },
          )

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
                `Nova versão v${nextLineageUpdate.updatedNode.currentVersion} de "${refId}" gerada por edição seletiva.`,
              diff: {
                fromVersion: freshTargetNode.currentVersion,
                toVersion: nextLineageUpdate.updatedNode.currentVersion,
                previousVersionPreserved: true,
                previousSha256: freshTargetNode.currentSha256,
                newSha256: primaryImg.sha256,
                editExistingVersion: Boolean(input.editExistingVersion),
                flaggedDownstreamRefIds: nextLineageUpdate.flaggedDownstreamRefIds,
                flaggedDependentSceneIds: nextLineageUpdate.flaggedDependentSceneIds,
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
            errorCode: becamePaidPost ? 'FREE_MODALITY_BECAME_PAID' : null,
            metadataPatch: {
              flowProjectId: effectiveFlowProjectId,
              flowProjectTitle: effectiveFlowProjectTitle,
              flowProjectUrl: buildFlowProjectUrl(effectiveFlowProjectId),
              accountId: observedAccountId,
              flowBalanceBefore,
              flowBalanceAfter,
              balanceDelta,
              unattributedBalanceDelta,
              creditAttribution,
              confirmedProviderCredits,
              estimatedCatalogCredits,
              recoveredFromCloudMedia,
              jobReportedCredits: finalJob?.creditsUsed ?? null,
              processingDurationMs,
              reconciliationDecision,
              sentReferencesAudit,
              artistChannelId: project.channelId ?? null,
              artistProfileId: selectedArtistProfile?.id ?? null,
              ingredientUploadCacheKeys: buildIngredientCacheMetadata(),
              transportAudits: verifiedIngredients.map((s) => ({
                ...s.transportAudit,
                uploadCacheKey: s.uploadCacheKey,
              })),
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

          return {
            updatedSummary: aiStudioRepository.getApprovalLedgerSummary(ledgerAnchor.id),
            lineageUpdate: nextLineageUpdate,
            graphArtifact: nextGraphArtifact,
            persistedFlowProjectId: effectiveFlowProjectId,
            persistedFlowProjectTitle: effectiveFlowProjectTitle,
          }
        },
        { flush: true },
      )
      const dbPersistedAtMs = Date.now()
      const persistDurationMs = Math.max(0, dbPersistedAtMs - persistStageStartedAt)
      const flowToAtlasVisibleMs = Number.isFinite(flowCompletedMs)
        ? Math.max(0, dbPersistedAtMs - flowCompletedMs)
        : detectedAtMs != null
          ? Math.max(0, dbPersistedAtMs - detectedAtMs)
          : undefined

      if (asyncJobId) {
        await this.asyncJobManager.recordCheckpoint({
          jobId: asyncJobId,
          status: 'downloading',
          checkpoint: 'saved_in_atlas',
          progressPercent: 95,
          stageLabel: `Salva no Atlas: ${targetNode.label}`,
          providerJobId: externalJobId,
        })
      }
      const uiNotifiedAtMs = Date.now()
      const uiNotifyMs = Math.max(0, uiNotifiedAtMs - dbPersistedAtMs)
      sharedFlowStageTimings.patchLatest(input.runId, 'reference', refId, {
        downloadMs: downloadDurationMs,
        saveToAtlasMs: saveToAtlasDurationMs,
        persistMs: persistDurationMs,
        uiNotifyMs,
        ...(flowToAtlasVisibleMs != null ? { flowToAtlasVisibleMs } : {}),
        totalMs: processingDurationMs,
        reconciliationDecision,
        timestamps: {
          ...(submittedAtIso ? { submittedAt: submittedAtIso } : {}),
          ...(flowCompletedAtIso ? { flowCompletedAt: flowCompletedAtIso } : {}),
          ...(detectedAtIso ? { detectedAt: detectedAtIso } : {}),
          downloadStartedAt: downloadStartedAtIso,
          downloadFinishedAt: new Date(downloadOnlyFinishedAtMs).toISOString(),
          savedToAtlasAt: new Date(savedToAtlasAtMs).toISOString(),
          dbPersistedAt: new Date(dbPersistedAtMs).toISOString(),
          uiNotifiedAt: new Date(uiNotifiedAtMs).toISOString(),
        },
      })
      logger.info('ai_studio.flow_pipeline.stage_timings', {
        runId: input.runId,
        targetKind: 'reference',
        targetId: refId,
        externalJobId,
        reconciliationDecision,
        detectLagMs: detectLagMs ?? null,
        downloadStartLagMs: downloadStartLagMs ?? null,
        downloadMs: downloadDurationMs,
        saveToAtlasMs: saveToAtlasDurationMs,
        persistMs: persistDurationMs,
        uiNotifyMs,
        flowToAtlasVisibleMs: flowToAtlasVisibleMs ?? null,
        totalMs: processingDurationMs,
      })

      // Proteção pós-job de modalidade gratuita: a imagem JÁ foi salva/preservada acima, mas se o provedor
      // efetivamente cobrou créditos neste job com expectedFreeOnly=true, invalida o cache e pausa o restante da fila!
      if (becamePaidPost) {
        const becamePaidPostMsg = `A modalidade "${primaryImg.modelUsed ?? chosenModelId ?? input.imageModel ?? 'imagem'}" cobrou ${actualCreditsConsumed} crédito(s) no Google Flow apesar de esperada gratuita (0 cr.). A imagem gerada foi salva no Atlas e o restante do lote foi pausado.`
        invalidateFlowPreflightForError('FREE_MODALITY_BECAME_PAID', null, becamePaidPostMsg)
        if (asyncJobId) {
          await this.asyncJobManager.failJob({
            jobId: asyncJobId,
            errorCode: 'FREE_MODALITY_BECAME_PAID',
            errorMessage: becamePaidPostMsg,
            providerJobId: externalJobId,
          })
        }
        return {
          status: 'needs_approval',
          requestId: input.requestId,
          jobId: externalJobId,
          cost: {
            estimatedCredits: reservedCreditsForJob,
            confirmedCredits: actualCreditsConsumed,
            estimatedUsd: 0,
            confirmedUsd: 0,
            mock: false,
          },
          error: {
            code: 'FREE_MODALITY_BECAME_PAID',
            message: becamePaidPostMsg,
          },
          data: {
            requestedModel: primaryImg.modelUsed ?? chosenModelId ?? input.imageModel ?? null,
            quotedCredits: actualCreditsConsumed,
            creditsUsed: actualCreditsConsumed,
            noAutomaticFallbackApplied: true,
            persistedMediaSaved: true,
            generatedImages: downloadedRecords,
          },
        }
      }

      const acceptUploadRightsAfter = this.provider.ensureSafeAcceptUploadRightsFalse
        ? await this.provider.ensureSafeAcceptUploadRightsFalse(false)
        : false
      acceptUploadRightsResetDone = true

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
          flowProjectId: persistedFlowProjectId,
          flowProjectTitle: persistedFlowProjectTitle,
          flowProjectUrl: buildFlowProjectUrl(persistedFlowProjectId),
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
            uploadCacheKey: s.uploadCacheKey,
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
            flowPilotVersion: resolvedFlowPilotVersion,
            compatHookHeader: healthReport?.compatHeader ?? preflightPayload.compatHeader ?? null,
            preflightCacheHit,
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

      // Toda referência visual gerada no Google Flow recebe upgrade automático para 4K (0 créditos)
      // em segundo plano, atualizando atomicamente arquivo, SHA-256 e grafo sem atrasar a prévia nem o QC.
      if (!input.neuralBeforeSubmit && primaryImg.remoteMediaId && persistedFlowProjectId) {
        this.enqueueReference4kUpgrade({
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          runId: input.runId,
          refId,
          version: lineageUpdate.updatedNode.currentVersion,
          remoteMediaId: primaryImg.remoteMediaId,
          flowProjectId: persistedFlowProjectId,
          projectRootDir,
        })
      }

      return response
    } catch (unexpectedErr) {
      const msg = unexpectedErr instanceof Error ? unexpectedErr.message : String(unexpectedErr)
      if (!ledgerReserved && isFlowSessionBusyError(unexpectedErr)) {
        if (asyncJobId) {
          await this.asyncJobManager.failJob({
            jobId: asyncJobId,
            errorCode: 'FLOW_SESSION_BUSY',
            errorMessage: msg,
          })
        }
        return {
          status: 'retryable_error',
          requestId: input.requestId,
          error: {
            code: 'FLOW_SESSION_BUSY',
            message: msg,
          },
        }
      }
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
      if (!acceptUploadRightsResetDone && this.provider.ensureSafeAcceptUploadRightsFalse) {
        await this.provider.ensureSafeAcceptUploadRightsFalse(false).catch(() => false)
      }
      if (!sessionLeaseReleased) {
        sessionLease.release()
      }
    }
  }

  enqueueReference4kUpgrade(input: {
    ownerUserId: string
    projectId: string
    runId: string
    refId: string
    version: number
    remoteMediaId: string
    flowProjectId: string
    projectRootDir: string
  }): boolean {
    if (process.env.ATLAS_DISABLE_AUTO_4K_UPGRADE === '1') return false
    if (process.env.VITEST === 'true' && !this.enableAuto4kUpgrade) return false
    const cleanMediaId = input.remoteMediaId?.trim()
    const cleanProjectId = input.flowProjectId?.trim()
    if (!cleanMediaId || !cleanProjectId) return false
    const dedupeKey = `${input.runId}:${input.refId}:v${input.version}`
    if (this.scheduledRef4kKeys.has(dedupeKey)) return false
    this.scheduledRef4kKeys.add(dedupeKey)
    return sharedBackground4kUpgradeCoordinator.enqueue({
      dedupeKey: cleanMediaId,
      run: async () => {
        await this.upgradeReferenceImageTo4k({
          ...input,
          remoteMediaId: cleanMediaId,
          flowProjectId: cleanProjectId,
          maxAttempts: 3,
        })
      },
    })
  }

  /**
   * Upgrade não-bloqueante em segundo plano de uma Referência Visual (P06) gerada no Google Flow
   * para a maior resolução gratuita (4K → 2K → original), sincronizando atomicamente arquivo,
   * SHA-256 e `VisualDependencyGraph` sem invalidar aprovação nem bloquear a fila.
   */
  async upgradeReferenceImageTo4k(input: {
    ownerUserId: string
    projectId: string
    runId: string
    refId: string
    version: number
    remoteMediaId: string
    flowProjectId: string
    projectRootDir: string
    maxAttempts?: number
  }): Promise<{
    upgraded: boolean
    reason: string
    width?: number
    height?: number
    localPath?: string
  }> {
    const cleanMediaId = input.remoteMediaId?.trim()
    const cleanProjectId = input.flowProjectId?.trim()
    if (!cleanMediaId || !cleanProjectId) {
      return { upgraded: false, reason: 'missing_remote_ids' }
    }
    if (typeof this.provider.downloadExistingMedia !== 'function') {
      return { upgraded: false, reason: 'download_existing_media_unsupported' }
    }
    const graphRec = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)
    const node = graphRec?.graph?.nodes?.[input.refId]
    const verEntry = node?.versionHistory?.find((v) => v.version === input.version)
    const currentPath = verEntry?.localPath || (node?.currentVersion === input.version ? node.currentLocalPath : null)
    if (!node || !currentPath || !fs.existsSync(currentPath)) {
      return { upgraded: false, reason: 'reference_file_missing' }
    }
    const curBuf = fs.readFileSync(currentPath)
    const curDims = extractBinaryImageDimensions(curBuf)
    if (curDims.width && curDims.height && Math.max(curDims.width, curDims.height) >= 3000) {
      return { upgraded: false, reason: 'already_4k' }
    }
    const oldSha = verEntry?.sha256 || node.currentSha256 || crypto.createHash('sha256').update(curBuf).digest('hex')
    const maxAttempts = Math.max(1, Math.min(4, Math.floor(input.maxAttempts ?? (process.env.VITEST === 'true' ? 1 : 3))))
    let lastReason = 'upgrade_error'
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-ref-4k-'))
      const tmpDest = path.join(tmpDir, `${input.refId}-v${input.version}-4k.png`)
      try {
        const dl = await this.provider.downloadExistingMedia(cleanMediaId, cleanProjectId, tmpDest, undefined)
        const downloadedPath = dl?.filePath && fs.existsSync(dl.filePath) ? dl.filePath : null
        if (!downloadedPath) {
          lastReason = 'download_missing'
          continue
        }
        const buf = fs.readFileSync(downloadedPath)
        const integrity = validateDownloadedMediaBuffer(buf, dl.mimeType, 'image')
        if (!integrity.valid) {
          lastReason = `invalid_buffer:${integrity.reason ?? 'unknown'}`
          continue
        }
        const dims = extractBinaryImageDimensions(buf)
        if (
          !dims.width ||
          !dims.height ||
          (dims.width <= (curDims.width ?? 0) && dims.height <= (curDims.height ?? 0))
        ) {
          return { upgraded: false, reason: 'not_higher_resolution' }
        }
        const decodeCheck = isImageFileDecodable(downloadedPath)
        if (!decodeCheck.decodable) {
          lastReason = `not_decodable:${decodeCheck.reason ?? 'unknown'}`
          continue
        }
        const extFromMime =
          dl.mimeType?.includes('jpeg') || path.extname(downloadedPath).toLowerCase() === '.jpg'
            ? '.jpg'
            : dl.mimeType?.includes('webp') || path.extname(downloadedPath).toLowerCase() === '.webp'
              ? '.webp'
              : '.png'
        const curParsed = path.parse(currentPath)
        const finalPath = path.join(curParsed.dir, `${curParsed.name}${extFromMime}`)
        const stagingPath = `${finalPath}.upgrade-${crypto.randomUUID().slice(0, 6)}.tmp`
        fs.copyFileSync(downloadedPath, stagingPath)
        try {
          fs.renameSync(stagingPath, finalPath)
        } catch {
          fs.copyFileSync(stagingPath, finalPath)
          await fs.promises.unlink(stagingPath).catch(() => undefined)
        }
        const newSha = crypto.createHash('sha256').update(buf).digest('hex')
        const newRelativePath = toProjectRelativePath(input.projectRootDir, finalPath)
        const resolvedMime =
          dl.mimeType || (extFromMime === '.jpg' ? 'image/jpeg' : extFromMime === '.webp' ? 'image/webp' : 'image/png')

        await withSerializedDbMutation(() => {
          const freshRec = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)
          if (!freshRec) return
          const freshNode = freshRec.graph.nodes[input.refId]
          if (!freshNode) return
          const entry = freshNode.versionHistory?.find((v) => v.version === input.version)
          if (entry) {
            entry.localPath = finalPath
            entry.relativePath = newRelativePath
            entry.sha256 = newSha
            entry.fileSize = buf.length
            entry.mimeType = resolvedMime
          }
          if (freshNode.currentVersion === input.version) {
            freshNode.currentLocalPath = finalPath
            freshNode.currentRelativePath = newRelativePath
            freshNode.currentSha256 = newSha
            freshNode.currentFileSize = buf.length
            freshNode.currentMimeType = resolvedMime
            if (freshNode.pilotQcAcceptance && freshNode.pilotQcAcceptance.verifiedSha256 === oldSha) {
              freshNode.pilotQcAcceptance.verifiedSha256 = newSha
            }
            if (freshNode.latestVisualQc && freshNode.latestVisualQc.inspectedSha256 === oldSha) {
              freshNode.latestVisualQc.inspectedSha256 = newSha
            }
          }
          freshNode.updatedAt = new Date().toISOString()
          freshRec.graph.updatedAt = freshNode.updatedAt
          aiStudioRepository.saveVisualDependencyGraph({
            ownerUserId: input.ownerUserId,
            projectId: input.projectId,
            runId: input.runId,
            graph: freshRec.graph,
            flowProjectId: freshRec.flowProjectId ?? cleanProjectId,
            flowProjectTitle: freshRec.flowProjectTitle,
          })
          writeAtomicJsonArtifact(
            input.projectRootDir,
            '04_Referencias',
            'DEPENDENCY_GRAPH_STATE.json',
            {
              projectId: input.projectId,
              runId: input.runId,
              flowProjectId: freshRec.flowProjectId ?? cleanProjectId,
              flowProjectTitle: freshRec.flowProjectTitle,
              flowProjectUrl: buildFlowProjectUrl(freshRec.flowProjectId ?? cleanProjectId),
              savedAt: freshNode.updatedAt,
              graph: freshRec.graph,
            },
          )
          const reg = flowImagesRegistry.registerImage({
            projectId: input.projectId,
            localPath: finalPath,
            name: `${freshNode.label || input.refId} (v${input.version} 4K)`,
            tagKey: (freshNode.bracketTag || `[${input.refId}]`).replace(/^\[|\]$/g, ''),
            type: 'imagem_aprovada',
            origin: 'flow_tag',
            approvalStatus: freshNode.status === 'approved' ? 'approved' : 'pending',
            reusable: true,
          })
          flowImagesRegistry.updateImageMeta(reg.id, { uploadRightsConsented: true })
        })

        if (finalPath !== currentPath && fs.existsSync(currentPath)) {
          await fs.promises.unlink(currentPath).catch(() => undefined)
        }
        logger.info('ai_studio.reference.upgraded_to_high_res', {
          runId: input.runId,
          refId: input.refId,
          version: input.version,
          attempt,
          previousWidth: curDims.width,
          previousHeight: curDims.height,
          width: dims.width,
          height: dims.height,
          localPath: finalPath,
        })
        return {
          upgraded: true,
          reason: dims.width >= 3000 || dims.height >= 2000 ? 'upgraded_4k' : 'upgraded_high_res',
          width: dims.width,
          height: dims.height,
          localPath: finalPath,
        }
      } catch (err) {
        lastReason = 'upgrade_error'
        logger.warn('ai_studio.reference.background_4k_upgrade_skipped', {
          runId: input.runId,
          refId: input.refId,
          version: input.version,
          attempt,
          maxAttempts,
          error: err instanceof Error ? err.message : String(err),
        })
      } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true })
      }
      if (attempt < maxAttempts) {
        const retryDelayMs = process.env.VITEST === 'true' ? 20 : 4_000 * attempt * attempt
        await new Promise((r) => setTimeout(r, retryDelayMs))
      }
    }
    return { upgraded: false, reason: lastReason }
  }
}

export const defaultFlowReferenceGenerationService = new FlowReferenceGenerationService()
