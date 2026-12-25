import { applyStagePlacementPolicy, resolveStagePlacementMode } from '../../../shared/aiStudio/stagePlacementPolicy'
import crypto from 'node:crypto'
import {
  applyMusicianIdentityLock,
  applySingerIdentityLock,
} from '../../../shared/aiStudio/singerIdentityLock'
import {
  applyGlobalImageRealismPolicy,
  applyGlobalVeo3RealismPolicy,
} from '../../../shared/aiStudio/photographicRealismPolicy'
import { mapProviderTimingsToStagePatch, sharedFlowStageTimings } from '../flow/flowStageTimings'
import { sharedBackground4kUpgradeCoordinator } from '../flow/background4kUpgradeCoordinator'
import { defaultSingerIdentityTraitsService } from './singerIdentityTraits'
import fs from 'node:fs'
import { sha256OfFileCached } from './fileSha256Cache'
import os from 'node:os'
import path from 'node:path'
import type {
  AiStudioApproval,
  AiStudioCostLedgerEntry,
  AiStudioSceneAssetRecord,
  ArtistIdentityProfile,
  SentFlowReferenceAuditEntry,
} from '../../../shared/aiStudio/types'
import type { ToolResultEnvelope } from '../../../shared/aiStudio/contracts'
import {
  collectAllArtistImagePathKeys,
  validateArtistBindingForImageGeneration,
} from '../../../shared/aiStudio/artistIdentityContinuity'
import {
  DEFAULT_FLOW_IMAGE_MAX_INGREDIENTS,
  selectFlowIngredientsWithHierarchy,
  type SceneIngredientCategory,
  type SceneMandatoryIngredientAudit,
  type SelectedFlowIngredient,
} from '../../../shared/aiStudio/flowIngredientHierarchy'
import {
  bindFlowScenePromptWithLoadedAliases,
  type BindFlowScenePromptResult,
} from '../../../shared/aiStudio/flowScenePromptBinder'
import {
  DEFAULT_AI_STUDIO_IMAGE_MODEL,
  resolveStrictRequestedImageModel,
} from '../../../shared/aiStudio/flowImageModels'
import {
  resolveStrictVideoModelForAccount,
  resolveVariantCreditQuote,
} from '../../../shared/aiStudio/flowAccountCapabilities'
import { syncPermanentIdentityRootsInGraph } from './permanentIdentityGraphSync'
import { isImageFileDecodable } from './imageDecodability'
import {
  FLOW_VIDEO_DOWNLOAD_QUALITY_META,
  type FlowImageRefType,
  type FlowPilotMediaItem,
  type FlowPilotSelftestReport,
  type FlowProjectMediaInspection,
  type FlowProviderCapabilities,
  type FlowRefSnapshot,
  type FlowVideoDownloadQuality,
  type FlowVideoGenerationSettings,
} from '../../../shared/flowVideo'
import type { RemoteFlowJobReconciliationState } from '../../../shared/aiStudio/ipcTypes'
import type { FlowProviderJobResult, FlowRemoteAssetRef } from '../flow/video/FlowProvider'
import {
  buildFlowProjectUrl,
  classifyRemoteFlowJobFromProjectInspection,
  extractFlowProjectIdFromText,
  isFlowTimeoutOrPostSubmitUncertainError,
} from './remoteFlowReconciliation'
import { recordCanonicalFlowProjectBinding } from './flowProjectBindingManager'
import {
  checkSceneGenerationReadiness,
  isReferenceApprovedForProduction,
  type BoundSceneReferenceToken,
  type VisualReferenceNodeKind,
} from '../../../shared/aiStudio/visualDependencyEngine'
import { evaluateSceneFrameLtx25Eligibility } from '../../../shared/aiStudio/sceneFrameQcGate'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { editorRepository } from '../../repositories/editorRepository'
import { flowImagesRegistry } from '../../repositories/flowImagesRegistry'
import { projectRepository } from '../../repositories/projectRepository'
import { getUserDataPath } from '../../paths'
import { acquireFlowSessionLease } from '../flow/flowSessionArbitrator'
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
  DEFAULT_FLOWPILOT_HTTP_URL,
  FlowPilotHttpError,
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
  FLOWPILOT_COMPAT_HOOK_VERSION,
} from './flowPilotSelectorCompatHooks'
import { getDefaultFlowCompatStore } from './flowCompat/flowCompatDefaultStore'
import {
  AiStudioAsyncJobManager,
  defaultAiStudioAsyncJobManager,
} from './AiStudioAsyncJobManager'
import { reserveCostBeforeDispatch } from './costReservation'
import { withSerializedDbMutation } from './dbMutationSerializer'
import {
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
import {
  defaultReferenceVisualQcService,
  type SceneFrameVisualQcEvaluator,
  type SceneFrameVisualQcReport,
  type SurgicalEditTargetRefKind,
} from './ReferenceVisualQcService'
import { logger } from '../logging/logger'
import { probeVideo } from '../media/ffmpegVideo'

function buildRunPhotorealismContextForScene(runId: string, extraContext?: string): string {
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
    // Context lookup is optional — never block generation if unavailable
  }
  if (extraContext?.trim()) parts.push(extraContext.trim())
  return parts.join('\n')
}

export interface FlowSceneAndBrollDeps {
  provider?: FlowPilotHttpProvider
  serviceManager?: Pick<FlowPilotServiceManager, 'ensureStarted' | 'isHealthy' | 'stopService'>
  asyncJobManager?: AiStudioAsyncJobManager
  sceneFrameQc?: SceneFrameVisualQcEvaluator | null
  httpUrl?: string
  pollIntervalMs?: number
  /** Espera máxima pela sessão FlowPilot ociosa antes do selftest (padrão 45 min). */
  flowPilotIdleMaxWaitMs?: number
  flowPilotIdlePollMs?: number
  maxPollTimeoutMs?: number
  verifyDomSelectorsOnStart?: boolean
  /** Habilita fila automática de upgrade 4K em testes (em produção é sempre ativa para toda imagem do Flow). */
  enableAuto4kUpgrade?: boolean
  /** Sobrescrita opcional das janelas de graça de reconciliação remota (usada em testes). */
  remoteReconciliationGraceOverrideMs?: {
    lowerPriorityVideoMs?: number
    standardVideoMs?: number
    imageMs?: number
  }
}

export interface PreparedSceneFrameIngredient extends SelectedFlowIngredient {
  diskSha256: string
  normalizedNodeKind: VisualReferenceNodeKind
}

export interface SceneFrameDispatchPlanBlocked {
  allowed: false
  status: 'fatal_error' | 'needs_approval' | 'conflict'
  errorCode: string
  message: string
  data?: Record<string, unknown>
}

export interface SceneFrameDispatchPlanReady {
  allowed: true
  project: NonNullable<ReturnType<typeof projectRepository.get>>
  graphRecord: NonNullable<ReturnType<typeof aiStudioRepository.getVisualDependencyGraph>>
  graphSynced: boolean
  selectedArtistProfile: ArtistIdentityProfile | null
  linkedRefIdsInDb: string[]
  boundRefs: BoundSceneReferenceToken[]
  resolvedSceneCategory: SceneIngredientCategory
  mandatoryAudit: SceneMandatoryIngredientAudit
  selectedIngredients: PreparedSceneFrameIngredient[]
  deferredByLimit: ReturnType<typeof selectFlowIngredientsWithHierarchy>['deferredByLimit']
  officialIdentityPreserved: boolean
  warnings: string[]
  promptBinding: BindFlowScenePromptResult
  sceneMeta: {
    storyboardCategory?: 'VOCAL_PERFORMANCE' | 'INSTRUMENTAL_PERFORMANCE' | 'NARRATIVE_BROLL'
    participants: string[]
    instruments: string[]
    framing: string
    cameraAngle: string
    spatialPosition: string
    sceneQcCriteria: string[]
  }
}

export type SceneFrameDispatchPlanResult =
  | SceneFrameDispatchPlanBlocked
  | SceneFrameDispatchPlanReady

export const DEFAULT_FLOW_VIDEO_TIMEOUT_MS = 0
/** Sem limite de tempo por padrão — o sistema acompanha até concluir ou falhar explicitamente. */
export const DEFAULT_FLOW_LOWER_PRIORITY_VIDEO_TIMEOUT_MS = 0
export const DEFAULT_FLOW_IMAGE_TIMEOUT_MS = 0

export function isLowerPriorityVideoModel(modelId?: string | null): boolean {
  return /lower\s*priority/i.test(modelId ?? '')
}

export function resolveFlowVideoPollTimeoutMs(
  modelId?: string | null,
  overrideMs?: number,
): number {
  if (typeof overrideMs === 'number' && Number.isFinite(overrideMs) && overrideMs > 0) {
    return overrideMs
  }
  return isLowerPriorityVideoModel(modelId)
    ? DEFAULT_FLOW_LOWER_PRIORITY_VIDEO_TIMEOUT_MS
    : DEFAULT_FLOW_VIDEO_TIMEOUT_MS
}

export function resolveFlowImagePollTimeoutMs(overrideMs?: number): number {
  if (typeof overrideMs === 'number' && Number.isFinite(overrideMs) && overrideMs > 0) {
    return overrideMs
  }
  return DEFAULT_FLOW_IMAGE_TIMEOUT_MS
}

export interface GenerateSceneInitialFrameInput {
  requestId: string
  ownerUserId: string
  projectId: string
  runId: string
  /** Opcional/legado: apenas âncora de telemetria; a execução não depende de autorização nem aplica tetos manuais. */
  approval?: AiStudioApproval | null
  sceneNumber: number
  sceneId: string
  prompt: string
  pertinentRefIds?: string[]
  sceneCategory?: 'VOCAL_PERFORMANCE' | 'INSTRUMENTAL_PERFORMANCE' | 'NARRATIVE_BROLL'
  participants?: string[]
  instruments?: string[]
  includeCharacterSheet?: boolean
  imageModel?: string
  aspectRatio?: '16:9' | '9:16' | '1:1'
  flowProjectId?: string
  flowNewProjectTitle?: string
  uploadRightsConsented?: boolean
  transportConfig?: ReferenceTransportConfig
  allowPilotQcDelegation?: boolean
  isolatedWorkspaceVerified?: boolean
  verifyDomSelectors?: boolean
  requireArtistRegistryProfile?: boolean
  expectedFreeOnly?: boolean
  /** Teto explícito de créditos por job repassado ao FlowPilot (0 = trava fail-closed gratuita). */
  maxCreditsPerJob?: number
  autoApproveOnQcPass?: boolean
  /** Permite deferir `/selftest` quando um job remoto já está ativo e `/health` + `atlasCompat` estão saudáveis. */
  allowBusyRemoteJob?: boolean
  /** ATLAS-QA-020: permite gerar frame B-roll narrativo em projetos standalone do Editor sem VisualDependencyGraph prévio. */
  allowStandaloneWithoutGraph?: boolean
}

/**
 * Teto de créditos aprovado explicitamente para um grupo de vídeos (opcional).
 * Ausente = comportamento atual. O controle lê o ledger, portanto sobrevive a pausa, retomada e reinício.
 */
export interface VideoCreditBudget {
  /** Identifica o grupo no ledger: ID do lote ou da solicitação individual. */
  id: string
  maxCreditsPerJob: number
  maxCreditsTotal: number
}

export function isValidVideoCreditBudget(b: Omit<VideoCreditBudget, 'id'>): boolean {
  return (
    Number.isSafeInteger(b.maxCreditsPerJob) &&
    Number.isSafeInteger(b.maxCreditsTotal) &&
    b.maxCreditsPerJob > 0 &&
    b.maxCreditsTotal >= b.maxCreditsPerJob
  )
}

/** Decide se o próximo vídeo cabe no teto. Retorna o motivo da recusa ou `null`. Função pura. */
export function checkVideoCreditBudget(input: {
  budget: VideoCreditBudget
  requestId: string
  quotedCredits: number | null
  entries: AiStudioCostLedgerEntry[]
}): { code: string; message: string } | null {
  const { budget, quotedCredits } = input
  const stop = (code: string, message: string) => ({ code: `CREDIT_BUDGET_${code}`, message })
  if (!budget.id || !isValidVideoCreditBudget(budget)) return stop('INVALID', 'Teto de créditos inválido.')
  if (quotedCredits == null || !Number.isFinite(quotedCredits) || quotedCredits < 0) {
    return stop('PRICE_UNKNOWN', 'O preço atual do modelo não foi confirmado; nada foi enviado.')
  }
  if (quotedCredits > budget.maxCreditsPerJob) {
    return stop('PER_JOB', `O preço atual (${quotedCredits} créditos) passa do limite por vídeo (${budget.maxCreditsPerJob}).`)
  }
  let committed = 0
  for (const entry of input.entries) {
    if (entry.metadata?.creditBudgetId !== budget.id) continue
    if (entry.status === 'reserved') {
      // A própria reserva é reutilizada pelo mesmo pedido e não conta duas vezes.
      if (entry.requestId !== input.requestId) committed += entry.reservedCredits
      continue
    }
    if (entry.status === 'released') {
      // Aceito pelo provedor e depois falho: o ledger grava 0, mas a cobrança não foi comprovada.
      if (entry.providerJobId) return stop('CHARGE_UNCONFIRMED', 'Um vídeo aceito pelo Flow falhou sem comprovação de cobrança.')
      continue
    }
    if (entry.status !== 'committed') return stop('CHARGE_UNCONFIRMED', 'Há um vídeo com cobrança incerta neste grupo.')
    if (entry.metadata?.creditAttribution !== 'confirmed_provider' || entry.actualCredits == null) {
      return stop('CHARGE_UNCONFIRMED', 'O Flow não confirmou os créditos cobrados em um vídeo anterior.')
    }
    if (entry.actualCredits > entry.reservedCredits) {
      return stop('CHARGE_ABOVE_QUOTE', 'O Flow cobrou mais que o preço cotado em um vídeo anterior.')
    }
    committed += entry.actualCredits
  }
  if (committed + quotedCredits > budget.maxCreditsTotal) {
    return stop('TOTAL', `O próximo vídeo passaria do teto total de ${budget.maxCreditsTotal} créditos (${committed} já comprometidos).`)
  }
  return null
}

export interface GenerateBrollVideoInput {
  requestId: string
  ownerUserId: string
  projectId: string
  runId: string
  /** Opcional/legado: apenas âncora de telemetria; a execução não depende de autorização nem aplica tetos manuais. */
  approval?: AiStudioApproval | null
  sceneNumber: number
  sceneId: string
  prompt: string
  initialFramePath?: string | null
  videoModel?: string
  durationSec?: number
  aspectRatio?: '16:9' | '9:16'
  /** Resolução desejada (ex.: `720p`, `1080p`), quando suportada pelo modelo real da conta. */
  resolution?: string
  /** Qualidade de download/upscale Veo. Padrão econômico: `original` (720p, 0 cr. de upscale). */
  downloadQuality?: FlowVideoDownloadQuality
  /** Exigido explicitamente para upscale pago (`1080p` ou `4k`). Nunca habilitado automaticamente. */
  authorizePaidUpscale?: boolean
  flowProjectId?: string
  flowNewProjectTitle?: string
  uploadRightsConsented?: boolean
  verifyDomSelectors?: boolean
  /** Trava de modalidade gratuita: bloqueia sem gastar créditos caso o modelo gratuito passe a cobrar créditos. */
  expectedFreeOnly?: boolean
  /** Teto explícito de créditos por job repassado ao FlowPilot (0 = trava fail-closed gratuita). */
  maxCreditsPerJob?: number
  /** Teto pago aprovado: conferido no ledger antes de cada envio e repassado ao FlowPilot por pedido. */
  videoCreditBudget?: VideoCreditBudget
  /** Exige frame inicial aprovado e não rejeitado em disco antes de gerar vídeo B-roll (padrão: true). */
  requireApprovedFrame?: boolean
  /** Quando true (cadeia automática B-roll), salva o vídeo concluído como aprovado após validação técnica. */
  autoApproveVideoOnComplete?: boolean
  /** Permite deferir `/selftest` quando um job remoto já está ativo e `/health` + `atlasCompat` estão saudáveis. */
  allowBusyRemoteJob?: boolean
}

export interface SubmittedSceneFrameJobContext {
  requestId: string
  jobId: string
  submittedJobId: string
  submittedAt: string
  timeoutMs: number
  ownerUserId: string
  projectId: string
  runId: string
  sceneNumber: number
  sceneId: string
  project: NonNullable<ReturnType<typeof projectRepository.get>>
  projectRootDir: string
  graphRecord: NonNullable<ReturnType<typeof aiStudioRepository.getVisualDependencyGraph>>
  desiredFlowProjectTitle: string
  resolvedBoundFlowProjectId: string | null
  selectedArtistProfile: ArtistIdentityProfile | null
  resolvedSceneCategory: SceneIngredientCategory
  mandatoryAudit: SceneMandatoryIngredientAudit
  finalSelectedSceneRefs: PreparedSceneFrameIngredient[]
  finalPromptBinding: BindFlowScenePromptResult
  flowRefs: FlowRefSnapshot[]
  dispatchedTransportFileNames: string[]
  sourceOrigins: Array<Record<string, unknown>>
  sentReferencesAudit: SentFlowReferenceAuditEntry[]
  officialIdentityPreserved: boolean
  runtimeWarnings: string[]
  sceneMeta: SceneFrameDispatchPlanReady['sceneMeta']
  matchedModelId: string
  quotedCredits: number | null
  creditsBefore: number | null
  expectedFreeOnly?: boolean
  autoApproveOnQcPass: boolean
  editMode?: 'surgical_edit'
  sourceMediaId?: string | null
  surgicalInstruction?: string | null
}

export interface SubmitSceneFrameSurgicalEditInput {
  requestId: string
  ownerUserId: string
  projectId: string
  runId: string
  approval?: AiStudioApproval | null
  sceneNumber: number
  sceneId: string
  instruction: string
  sourceMediaId?: string | null
  flowProjectId?: string | null
  sourceAssetId?: string | null
  explicitRefIds?: string[]
  targetRefKinds?: SurgicalEditTargetRefKind[]
  sceneCategory?: 'VOCAL_PERFORMANCE' | 'INSTRUMENTAL_PERFORMANCE' | 'NARRATIVE_BROLL'
  participants?: string[]
  instruments?: string[]
  imageModel?: string
  aspectRatio?: '16:9' | '9:16' | '1:1'
  maxCreditsPerJob?: number
  expectedFreeOnly?: boolean
  autoApproveOnQcPass?: boolean
  allowBusyRemoteJob?: boolean
  transportConfig?: ReferenceTransportConfig
  sourceTrigger?: 'auto_qc_repair' | 'manual_storyboard'
}

export interface SurgicalEditSceneFrameInput extends SubmitSceneFrameSurgicalEditInput {
  runQc?: boolean
  upgradeTo4kOnComplete?: boolean
}

export interface SubmittedBrollVideoJobContext {
  requestId: string
  jobId: string
  submittedJobId: string
  submittedAt: string
  timeoutMs: number
  isLowerPriority: boolean
  ownerUserId: string
  projectId: string
  runId: string
  sceneNumber: number
  sceneId: string
  prompt: string
  projectRootDir: string
  matchedModelId: string
  duration: number
  chosenDownloadQuality: FlowVideoDownloadQuality
  baseQuotedCredits: number | null
  estimatedUpscaleCredits: number
  totalQuotedCredits: number | null
  creditsBefore: number | null
  expectedFreeOnly?: boolean
  sourceOrigins: Array<Record<string, unknown>>
  autoApproveVideoOnComplete: boolean
  flowProjectId?: string | null
  flowProjectUrl?: string | null
  startFrameFileName?: string | null
}

export type RemoteFlowJobPollResult =
  | { ok: true; job: FlowProviderJobResult }
  | {
    ok: false
    notFound: boolean
    rateLimited: boolean
    transient: boolean
    errorCode: string
    errorMessage: string
  }

export type ReconciledLedgerFlowJobOutcome =
  | {
    outcome: 'still_running'
    reconciliationState: 'processing'
    providerJobId: string
    flowProjectId: string | null
    flowProjectUrl: string | null
    startFrameFileName: string | null
    remoteJob: FlowProviderJobResult
    summary: string
  }
  | {
    outcome: 'processing_in_flow'
    reconciliationState: 'processing'
    providerJobId: string
    flowProjectId: string | null
    flowProjectUrl: string | null
    startFrameFileName: string | null
    supportsProjectInspection: boolean
    summary: string
    errorMessage: string
  }
  | {
    outcome: 'ready_for_download'
    reconciliationState: 'completed'
    providerJobId: string
    flowProjectId: string | null
    flowProjectUrl: string | null
    startFrameFileName: string | null
    remoteJob: FlowProviderJobResult
    recoveredRemoteMediaId?: string | null
    recoverySource: 'flowpilot_job' | 'google_flow_project_media'
    summary: string
  }
  | {
    outcome: 'timed_out_remote_exists'
    reconciliationState: 'indeterminate'
    providerJobId: string
    flowProjectId: string | null
    flowProjectUrl: string | null
    startFrameFileName: string | null
    supportsProjectInspection: boolean
    summary: string
    errorMessage: string
  }
  | {
    outcome: 'not_found_released'
    reconciliationState: 'not_found'
    providerJobId: string
    flowProjectId: string | null
    flowProjectUrl: string | null
    startFrameFileName: string | null
    summary: string
    errorMessage: string
  }
  | {
    outcome: 'failed_released'
    reconciliationState: 'definitively_failed'
    providerJobId: string
    flowProjectId: string | null
    flowProjectUrl: string | null
    startFrameFileName: string | null
    summary: string
    errorMessage: string
  }
  | {
    outcome: 'transient_error'
    reconciliationState: 'indeterminate'
    providerJobId: string
    flowProjectId: string | null
    flowProjectUrl: string | null
    startFrameFileName: string | null
    rateLimited: boolean
    supportsProjectInspection: boolean
    summary: string
    errorMessage: string
  }

function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex')
}

function inferFlowRefTypeForNode(nodeKind: string): FlowImageRefType {
  if (nodeKind.includes('singer')) return 'cantor'
  if (nodeKind.includes('band') || nodeKind.includes('musician')) return 'banda'
  if (nodeKind.includes('architecture') || nodeKind === 'stage_master_composition') return 'cenario'
  if (nodeKind.includes('narrative_character')) return 'personagem'
  if (nodeKind === 'vehicle_or_prop') return 'objeto'
  return 'outro'
}

function extFromImageMime(mimeType?: string): string {
  const m = (mimeType ?? '').toLowerCase()
  if (m.includes('jpeg') || m.includes('jpg')) return '.jpg'
  if (m.includes('webp')) return '.webp'
  return '.png'
}

function asStringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return raw.map((v) => String(v ?? '').trim()).filter(Boolean)
}

function quoteModelCredits(
  rawCredits: number | Record<string, number> | undefined,
  durationSec?: number,
): number | null {
  if (typeof rawCredits === 'number' && Number.isFinite(rawCredits)) return rawCredits
  if (rawCredits && typeof rawCredits === 'object') {
    const durKey = durationSec ? `${durationSec}s` : null
    if (durKey && typeof rawCredits[durKey] === 'number') return rawCredits[durKey]!
    const resDurKey = durationSec ? `720p-${durationSec}s` : null
    if (resDurKey && typeof rawCredits[resDurKey] === 'number') return rawCredits[resDurKey]!
    const first = Object.values(rawCredits).find((v) => typeof v === 'number' && Number.isFinite(v))
    if (typeof first === 'number') return first
  }
  return null
}

function buildFlowSettings(input: {
  imageModel?: string
  videoModel?: string
  aspectRatio?: '16:9' | '9:16' | '1:1'
  durationSec?: number
  resolution?: string
  videoDownloadQuality?: FlowVideoDownloadQuality
  variants?: number
  maxCreditsPerJob?: number
}): FlowVideoGenerationSettings {
  return {
    aspectRatio: input.aspectRatio ?? '16:9',
    durationSec: input.durationSec ?? 0,
    resolution: input.resolution ?? '',
    videoDownloadQuality: input.videoDownloadQuality ?? 'original',
    imageModel: input.imageModel ?? 'Nano Banana Pro',
    videoModel: input.videoModel ?? 'Veo 3.1 - Lite [Lower Priority]',
    imageVariants: input.variants ?? 1,
    priority: 'normal',
    ...(typeof input.maxCreditsPerJob === 'number' &&
    Number.isFinite(input.maxCreditsPerJob) &&
    input.maxCreditsPerJob >= 0
      ? { maxCreditsPerJob: input.maxCreditsPerJob }
      : {}),
  }
}

const sbInjectedProviderScopeIds = new WeakMap<object, number>()
let nextSbInjectedProviderScopeId = 1

function resolveSbPreflightScope(
  httpUrl: string,
  provider: object,
  usesCustomProvider: boolean,
): string {
  const normUrl = httpUrl.replace(/\/+$/, '').toLowerCase()
  if (!usesCustomProvider || provider instanceof FlowPilotHttpProvider) {
    return `http:${normUrl}`
  }
  let id = sbInjectedProviderScopeIds.get(provider)
  if (!id) {
    id = nextSbInjectedProviderScopeId++
    sbInjectedProviderScopeIds.set(provider, id)
  }
  return `injected:${id}:${normUrl}`
}

interface SceneImagePreflightPayload {
  matchedModelId: string
  quotedCredits: number | null
  providerMaxRefs: number
  creditsBefore: number | null
  compatRevision: string
  accountId: string
}

interface SceneVideoPreflightPayload {
  matchedModelId: string
  duration: number
  supportedDurations: number[]
  baseQuotedCredits: number | null
  creditsBefore: number | null
  compatRevision: string
  accountId: string
}

function sbTransportConfigSignature(cfg?: ReferenceTransportConfig): string {
  if (!cfg) return 'default'
  return `${cfg.visualComplexity ?? ''}:${cfg.maxLongEdgePx ?? ''}:${cfg.optimizeThresholdBytes ?? ''}:${cfg.providerMaxBytes ?? ''}:${cfg.ffmpegQscale ?? ''}`
}

export class FlowSceneAndBrollService {
  private readonly deps: FlowSceneAndBrollDeps
  private defaultProviderInstance: FlowPilotHttpProvider | null = null
  private readonly scheduled4kAssetIds = new Set<string>()
  private readonly inFlight4kAssetIds = new Set<string>()

  constructor(deps: FlowSceneAndBrollDeps = {}) {
    this.deps = deps
  }

  /**
   * Enfileira upgrade 4K automático em segundo plano (com deduplicação e até 3 retentativas)
   * no coordenador global único (concorrência = 1, cedendo vez a criações ativas).
   */
  enqueueBackground4kUpgrade(input: {
    ownerUserId: string
    projectId: string
    runId: string
    assetId: string
    sceneId: string
    remoteMediaId: string
    flowProjectId: string
  }): boolean {
    if (process.env.ATLAS_DISABLE_AUTO_4K_UPGRADE === '1') return false
    if (process.env.VITEST === 'true' && this.deps.enableAuto4kUpgrade !== true) return false
    const cleanMediaId = input.remoteMediaId?.trim()
    const cleanProjectId = input.flowProjectId?.trim()
    if (!input.assetId || !cleanMediaId || !cleanProjectId) return false
    if (this.scheduled4kAssetIds.has(input.assetId)) return false
    this.scheduled4kAssetIds.add(input.assetId)
    return sharedBackground4kUpgradeCoordinator.enqueue({
      dedupeKey: cleanMediaId,
      run: async () => {
        await this.upgradeApprovedSceneFrameTo4k({
          ...input,
          remoteMediaId: cleanMediaId,
          flowProjectId: cleanProjectId,
          maxAttempts: 3,
        })
      },
    })
  }

  private getPreflightScope(provider: FlowPilotHttpProvider): string {
    return resolveSbPreflightScope(this.getHttpUrl(), provider, Boolean(this.deps.provider))
  }

  getPollIntervalMs(): number {
    return this.deps.pollIntervalMs ?? 1_000
  }

  getVideoPollIntervalMs(): number {
    return this.deps.pollIntervalMs ?? 1_500
  }

  getMaxPollTimeoutOverrideMs(): number | undefined {
    return this.deps.maxPollTimeoutMs
  }

  supportsRemoteProjectInspection(): boolean {
    const provider = this.getProvider()
    return (
      typeof provider.inspectProjectMedia === 'function' ||
      typeof provider.listProjectMedia === 'function'
    )
  }

  async inspectRemoteFlowProject(
    flowProjectId: string,
    opts: { limit?: number; stopAfterTitle?: string } = {},
  ): Promise<FlowProjectMediaInspection | null> {
    const cleanId = flowProjectId.trim()
    if (!cleanId) return null
    const provider = this.getProvider()
    const limit = Math.max(1, Math.min(100, Math.floor(opts.limit ?? 100)))
    try {
      if (typeof provider.inspectProjectMedia === 'function') {
        return await provider.inspectProjectMedia(cleanId, {
          limit,
          stopAfterTitle: opts.stopAfterTitle,
        })
      }
      if (typeof provider.listProjectMedia === 'function') {
        const media = await provider.listProjectMedia(cleanId, limit)
        return {
          projectId: cleanId,
          media,
          reachedEnd: media.length < limit,
          queued: false,
          gridState: null,
        }
      }
    } catch (err) {
      logger.warn('ai_studio.remote_reconciliation.shared_project_inspection_failed', {
        flowProjectId: cleanId,
        error: err instanceof Error ? err.message : String(err),
      })
    }
    return null
  }

  private getHttpUrl(): string {
    return (this.deps.httpUrl ?? DEFAULT_FLOWPILOT_HTTP_URL).trim()
  }

  private getProvider(): FlowPilotHttpProvider {
    if (this.deps.provider) return this.deps.provider
    if (!this.defaultProviderInstance) {
      const httpUrl = this.getHttpUrl()
      this.defaultProviderInstance = new FlowPilotHttpProvider(() => ({
        httpUrl,
        authToken: resolveFlowPilotToken().token,
        timeoutMs: 60_000,
        isAllowedLocalFile: (candidatePath) => flowImagesRegistry.isKnownImagePath(candidatePath),
      }))
    }
    return this.defaultProviderInstance
  }

  async getProviderCapabilitiesSnapshot(
    opts: { forceRefresh?: boolean; probeMode?: 'quick' | 'full' } = {},
  ): Promise<FlowProviderCapabilities | null> {
    const provider = this.getProvider()
    if (typeof provider.capabilities !== 'function') return null
    try {
      return await provider.capabilities({
        forceRefresh: opts.forceRefresh ?? false,
        probeMode: opts.probeMode ?? 'quick',
      })
    } catch {
      return typeof provider.getCachedCapabilities === 'function'
        ? provider.getCachedCapabilities()
        : null
    }
  }

  async listActiveRemoteFlowJobs(): Promise<FlowProviderJobResult[]> {
    const provider = this.getProvider()
    if (typeof provider.listJobs !== 'function') return []
    try {
      const jobs = await provider.listJobs({ limit: 50 })
      return jobs.filter((j) => j.status === 'queued' || j.status === 'running')
    } catch {
      return []
    }
  }

  /**
   * Reconciliação prévia somente-leitura contra `GET /jobs` do FlowPilot (nunca bloqueada por jobs ativos):
   * - Vincula entradas `reserved` / `uncertain_needs_reconciliation` que perderam `providerJobId` por falha de rede
   *   a jobs remotos correspondentes (evitando qualquer reenvio duplicado!).
   * - Relata quantos jobs remotos desta produção estão ativos, concluídos aguardando download ou excedidos.
   */
  async reconcilePendingLedgerEntriesWithRemoteJobs(runId: string): Promise<{
    checkedLedgerCount: number
    linkedMissingProviderJobIds: number
    activeRemoteJobsCount: number
    completedRecoverableCount: number
    timedOutRemoteExistsCount: number
    remoteReachable: boolean
  }> {
    const openEntries = aiStudioRepository
      .listCostLedgerByRun(runId)
      .filter(
        (entry) =>
          (entry.status === 'reserved' || entry.status === 'uncertain_needs_reconciliation') &&
          (entry.toolName === 'flow_generate_image' || entry.toolName === 'flow_generate_broll'),
      )

    const provider = openEntries.length > 0 ? this.getProvider() : null
    if (typeof provider?.listJobs !== 'function') {
      return {
        checkedLedgerCount: openEntries.length,
        linkedMissingProviderJobIds: 0,
        activeRemoteJobsCount: 0,
        completedRecoverableCount: 0,
        timedOutRemoteExistsCount: 0,
        remoteReachable: false,
      }
    }

    let remoteJobs: FlowProviderJobResult[] = []
    try {
      remoteJobs = await provider.listJobs({ limit: 80 })
    } catch {
      return {
        checkedLedgerCount: openEntries.length,
        linkedMissingProviderJobIds: 0,
        activeRemoteJobsCount: 0,
        completedRecoverableCount: 0,
        timedOutRemoteExistsCount: 0,
        remoteReachable: false,
      }
    }

    const byId = new Map(remoteJobs.map((j) => [j.externalJobId, j]))
    const alreadyLinkedIds = new Set(
      aiStudioRepository
        .listCostLedgerByRun(runId)
        .map((e) => e.providerJobId?.trim())
        .filter((id): id is string => Boolean(id)),
    )

    let linkedMissingProviderJobIds = 0
    let activeRemoteJobsCount = 0
    let completedRecoverableCount = 0
    let timedOutRemoteExistsCount = 0

    for (const entry of openEntries) {
      let providerJobId = entry.providerJobId?.trim() || ''
      let matched = providerJobId ? byId.get(providerJobId) ?? null : null

      // Se a submissão sofreu timeout de transporte antes de salvar `providerJobId`,
      // procura no histórico recente do FlowPilot um job da mesma modalidade e janela temporal para evitar duplicação!
      if (!matched && !providerJobId) {
        const entryMs = Date.parse(entry.createdAt)
        const expectedType = entry.toolName === 'flow_generate_broll' ? 'video' : 'image'
        const candidate = remoteJobs.find((rj) => {
          if (alreadyLinkedIds.has(rj.externalJobId)) return false
          const jobType =
            rj.requestType === 'video' || rj.requestType === 'image'
              ? rj.requestType
              : rj.assets?.[0]?.mimeType?.startsWith('video/')
                ? 'video'
                : (rj.stageLabel ?? '').toLowerCase().includes('vídeo')
                  ? 'video'
                  : 'image'
          const tsRaw = rj.createdAt ?? rj.startedAt ?? ''
          const jobMs = tsRaw ? Date.parse(tsRaw) : NaN
          const withinWindow =
            Number.isFinite(entryMs) &&
            Number.isFinite(jobMs) &&
            jobMs >= entryMs - 15_000 &&
            jobMs <= entryMs + 120_000
          if (!withinWindow) return false
          return expectedType === jobType || rj.status === 'queued' || rj.status === 'running'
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
              },
            })
          })
        }
      }

      if (!matched) continue
      if (matched.status === 'queued' || matched.status === 'running') {
        activeRemoteJobsCount += 1
      } else if (matched.status === 'completed' && matched.assets && matched.assets.length > 0) {
        completedRecoverableCount += 1
      } else if (
        matched.status === 'failed' &&
        isFlowTimeoutOrPostSubmitUncertainError(matched.errorCode, matched.errorMessage)
      ) {
        timedOutRemoteExistsCount += 1
      } else if (
        entry.status === 'uncertain_needs_reconciliation' &&
        (matched.status === 'failed' || matched.status === 'cancelled')
      ) {
        // Falha definitiva ou cancelamento confirmado no FlowPilot: libera automaticamente sem exigir ação humana.
        await withSerializedDbMutation(() => {
          aiStudioRepository.reconcileCostLedgerEntry({
            targetRequestId: entry.requestId,
            providerOutcome: 'never_received_by_provider',
            actualCredits: 0,
            actualUsd: 0,
            providerJobId,
          })
        })
      }
    }

    const totalRemoteActive = remoteJobs.filter(
      (j) => j.status === 'queued' || j.status === 'running',
    ).length

    return {
      checkedLedgerCount: openEntries.length,
      linkedMissingProviderJobIds,
      activeRemoteJobsCount: Math.max(activeRemoteJobsCount, totalRemoteActive),
      completedRecoverableCount,
      timedOutRemoteExistsCount,
      remoteReachable: true,
    }
  }

  /**
   * Consulta o status real de um job remoto no FlowPilot (`GET /jobs/:id`) sem travar o navegador nem o lease de sessão.
   */
  async pollRemoteFlowJob(providerJobId: string): Promise<RemoteFlowJobPollResult> {
    const provider = this.getProvider()
    try {
      const job = await provider.getJob(providerJobId)
      return { ok: true, job }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      const isHttp = error instanceof FlowPilotHttpError
      const notFound =
        (isHttp && (error.status === 404 || error.code === 'job_not_found' || error.code === 'not_found')) ||
        /\b404\b|job_not_found|n[aã]o\s+encontrado/i.test(msg)
      const rateLimited =
        (isHttp && error.status === 429) || /\b429\b|rate\s*limit|too\s*many\s*requests/i.test(msg)
      return {
        ok: false,
        notFound,
        rateLimited,
        transient: !notFound,
        errorCode: isHttp && error.code ? error.code : rateLimited ? 'FLOW_RATE_LIMITED' : notFound ? 'FLOW_JOB_NOT_FOUND' : 'FLOW_POLL_TRANSPORT_ERROR',
        errorMessage: msg,
      }
    }
  }

  /**
   * Coleta IDs de mídia já vinculados a outras cenas/assets/jobs da produção para impedir
   * associação cruzada e fornecer âncoras cronológicas ao classificador de reconciliação remota.
   */
  private async collectRunClaimedAndPriorMediaIds(input: {
    runId: string
    ownerUserId: string
    excludeRequestId: string
    excludeProviderJobId: string
    submittedAtIso: string | null
    flowProjectId: string | null
  }): Promise<{
    claimedMediaIds: Set<string>
    priorMediaIds: Set<string>
  }> {
    const claimedMediaIds = new Set<string>()
    const priorMediaIds = new Set<string>()
    const submittedAtMs = input.submittedAtIso ? Date.parse(input.submittedAtIso) : NaN

    const assets = aiStudioRepository.listSceneAssetsByRun(input.runId, input.ownerUserId)
    for (const asset of assets) {
      if (asset.externalJobId && asset.externalJobId === input.excludeProviderJobId) continue
      const qc =
        asset.qcReport && typeof asset.qcReport === 'object'
          ? (asset.qcReport as Record<string, unknown>)
          : null
      const fromQc = typeof qc?.remoteMediaId === 'string' ? qc.remoteMediaId.trim() : ''
      if (fromQc) {
        claimedMediaIds.add(fromQc)
        const createdMs = Date.parse(asset.createdAt)
        if (Number.isFinite(submittedAtMs) && Number.isFinite(createdMs) && createdMs < submittedAtMs) {
          priorMediaIds.add(fromQc)
        }
      }
      if (Array.isArray(asset.sourceOrigins)) {
        for (const origin of asset.sourceOrigins) {
          if (origin && typeof origin === 'object') {
            const rid = typeof (origin as Record<string, unknown>).remoteMediaId === 'string'
              ? String((origin as Record<string, unknown>).remoteMediaId).trim()
              : ''
            if (rid) claimedMediaIds.add(rid)
          }
        }
      }
    }

    const ledgerRows = aiStudioRepository.listCostLedgerByRun(input.runId)
    for (const row of ledgerRows) {
      if (row.requestId === input.excludeRequestId) continue
      const meta = (row.metadata ?? {}) as Record<string, unknown>
      const rowMs = Date.parse(row.updatedAt || row.createdAt)
      const isPrior = Number.isFinite(submittedAtMs) && Number.isFinite(rowMs) && rowMs < submittedAtMs
      const recordMediaId = (rawId: unknown) => {
        const clean = typeof rawId === 'string' ? rawId.trim() : ''
        if (!clean) return
        claimedMediaIds.add(clean)
        if (isPrior) priorMediaIds.add(clean)
      }
      recordMediaId(meta.remoteMediaId)
      if (Array.isArray(meta.remoteMediaIds)) {
        for (const item of meta.remoteMediaIds) recordMediaId(item)
      }
      // Coleta `metadata.downloadedFiles[].remoteMediaId` gravado por FlowReferenceGenerationService
      // para que imagens de referência nunca sejam classificadas como frames de cena não reivindicados.
      if (Array.isArray(meta.downloadedFiles)) {
        for (const item of meta.downloadedFiles) {
          if (item && typeof item === 'object') {
            recordMediaId((item as { remoteMediaId?: unknown }).remoteMediaId)
          }
        }
      }
    }

    const provider = this.getProvider()
    if (typeof provider.listJobs === 'function') {
      const jobs = await provider.listJobs({ limit: 200 }).catch(() => [] as FlowProviderJobResult[])
      for (const job of jobs) {
        if (job.externalJobId === input.excludeProviderJobId) continue
        if (
          input.flowProjectId &&
          job.flowProjectId &&
          job.flowProjectId !== input.flowProjectId
        ) {
          continue
        }
        if (job.status !== 'completed' || !job.assets || job.assets.length === 0) continue
        const refTs = Date.parse(job.finishedAt ?? job.createdAt ?? '')
        for (const asset of job.assets) {
          const mid =
            (typeof asset.metadata?.mediaId === 'string' && asset.metadata.mediaId.trim()) ||
            (asset.id && !asset.id.includes(':') ? asset.id.trim() : '')
          if (!mid) continue
          claimedMediaIds.add(mid)
          if (Number.isFinite(submittedAtMs) && Number.isFinite(refTs) && refTs < submittedAtMs) {
            priorMediaIds.add(mid)
          }
        }
      }
    }

    return { claimedMediaIds, priorMediaIds }
  }

  /**
   * Watchdog / reconciliação automática profunda de um job remoto persistido no ledger
   * (`uncertain_needs_reconciliation` ou `reserved`).
   */
  async recoverOrReconcileLedgerFlowJob(input: {
    ledgerEntry: AiStudioCostLedgerEntry
    jobId?: string | null
    allowGoogleFlowProjectInspection?: boolean
    preloadedProjectInspection?: FlowProjectMediaInspection | null
  }): Promise<ReconciledLedgerFlowJobOutcome> {
    const providerJobId = input.ledgerEntry.providerJobId?.trim() || ''
    const isVideo = input.ledgerEntry.toolName === 'flow_generate_broll'
    const existingMeta = (input.ledgerEntry.metadata ?? {}) as Record<string, unknown>
    const graphRec = aiStudioRepository.getVisualDependencyGraph(
      input.ledgerEntry.runId,
      input.ledgerEntry.ownerUserId,
    )
    const supportsProjectInspection = this.supportsRemoteProjectInspection()

    const initialFlowProjectId =
      (typeof existingMeta.flowProjectId === 'string' && existingMeta.flowProjectId.trim()) ||
      extractFlowProjectIdFromText(
        typeof existingMeta.flowProjectUrl === 'string' ? existingMeta.flowProjectUrl : null,
      ) ||
      extractFlowProjectIdFromText(
        typeof existingMeta.remoteErrorMessage === 'string' ? existingMeta.remoteErrorMessage : null,
      ) ||
      graphRec?.flowProjectId?.trim() ||
      null
    const initialStartFrame =
      typeof existingMeta.startFrameFileName === 'string' && existingMeta.startFrameFileName.trim()
        ? existingMeta.startFrameFileName.trim()
        : null

    if (!providerJobId) {
      return {
        outcome: 'transient_error',
        reconciliationState: 'indeterminate',
        providerJobId: '',
        flowProjectId: initialFlowProjectId,
        flowProjectUrl: buildFlowProjectUrl(initialFlowProjectId),
        startFrameFileName: initialStartFrame,
        rateLimited: false,
        supportsProjectInspection,
        summary: `Entrada de ledger ${input.ledgerEntry.requestId} sem providerJobId para consulta remota.`,
        errorMessage: `Entrada de ledger ${input.ledgerEntry.requestId} sem providerJobId para consulta remota.`,
      }
    }

    const poll = await this.pollRemoteFlowJob(providerJobId)
    const checkedAt = new Date().toISOString()
    const prevAttempts =
      typeof existingMeta.reconciliationAttempts === 'number' &&
      Number.isFinite(existingMeta.reconciliationAttempts)
        ? existingMeta.reconciliationAttempts
        : 0
    const nextAttempts = prevAttempts + 1

    if (!poll.ok && !poll.notFound) {
      return {
        outcome: 'transient_error',
        reconciliationState: 'indeterminate',
        providerJobId,
        flowProjectId: initialFlowProjectId,
        flowProjectUrl: buildFlowProjectUrl(initialFlowProjectId),
        startFrameFileName: initialStartFrame,
        rateLimited: poll.rateLimited,
        supportsProjectInspection,
        summary: `Falha temporária ao consultar status remoto de ${providerJobId}: ${poll.errorMessage}`,
        errorMessage: poll.errorMessage,
      }
    }

    const remoteJob = poll.ok ? poll.job : null
    const flowPilotNotFound = !poll.ok && poll.notFound

    const resolvedFlowProjectId =
      remoteJob?.flowProjectId?.trim() ||
      remoteJob?.resolvedFlowProjectId?.trim() ||
      extractFlowProjectIdFromText(remoteJob?.errorMessage) ||
      initialFlowProjectId
    const resolvedFlowProjectUrl = buildFlowProjectUrl(resolvedFlowProjectId)
    const resolvedStartFrame =
      remoteJob?.startFrameFileName?.trim() || initialStartFrame || null
    const submittedAtIso =
      remoteJob?.createdAt?.trim() ||
      (typeof existingMeta.submittedAt === 'string' && existingMeta.submittedAt.trim()) ||
      input.ledgerEntry.createdAt
    const modelStr =
      remoteJob?.modelUsed?.trim() ||
      (typeof existingMeta.model === 'string' && existingMeta.model.trim()
        ? existingMeta.model.trim()
        : null)
    const isLowerPriority = isVideo && isLowerPriorityVideoModel(modelStr)

    const needsProjectInspection =
      flowPilotNotFound ||
      Boolean(
        remoteJob &&
        remoteJob.status === 'failed' &&
        isFlowTimeoutOrPostSubmitUncertainError(remoteJob.errorCode, remoteJob.errorMessage),
      )

    let inspection: FlowProjectMediaInspection | null = null
    if (
      needsProjectInspection &&
      input.allowGoogleFlowProjectInspection !== false &&
      resolvedFlowProjectId &&
      supportsProjectInspection
    ) {
      if (
        input.preloadedProjectInspection &&
        input.preloadedProjectInspection.projectId === resolvedFlowProjectId
      ) {
        inspection = input.preloadedProjectInspection
      } else {
        const provider = this.getProvider()
        try {
          if (typeof provider.inspectProjectMedia === 'function') {
            inspection = await provider.inspectProjectMedia(resolvedFlowProjectId, {
              limit: 100,
              stopAfterTitle: resolvedStartFrame ?? undefined,
            })
          } else if (typeof provider.listProjectMedia === 'function') {
            const media = await provider.listProjectMedia(resolvedFlowProjectId, 100)
            inspection = {
              projectId: resolvedFlowProjectId,
              media,
              reachedEnd: media.length < 100,
              queued: false,
              gridState: null,
            }
          }
        } catch (inspectErr) {
          logger.warn('ai_studio.remote_reconciliation.project_inspection_failed', {
            runId: input.ledgerEntry.runId,
            providerJobId,
            flowProjectId: resolvedFlowProjectId,
            error: inspectErr instanceof Error ? inspectErr.message : String(inspectErr),
          })
          inspection = null
        }
      }
    }

    const sceneRow =
      input.ledgerEntry.sceneNumber != null
        ? aiStudioRepository
          .listStoryboardScenes(input.ledgerEntry.runId, input.ledgerEntry.ownerUserId)
          .find((s) => s.sceneNumber === input.ledgerEntry.sceneNumber)
        : null
    const scenePrompt =
      remoteJob?.promptText?.trim() ||
      (isVideo
        ? sceneRow?.veoPrompt?.trim() || sceneRow?.flowPrompt?.trim()
        : sceneRow?.flowPrompt?.trim()) ||
      (typeof existingMeta.promptFingerprint === 'string' ? existingMeta.promptFingerprint : '') ||
      ''

    const { claimedMediaIds, priorMediaIds } = needsProjectInspection
      ? await this.collectRunClaimedAndPriorMediaIds({
        runId: input.ledgerEntry.runId,
        ownerUserId: input.ledgerEntry.ownerUserId,
        excludeRequestId: input.ledgerEntry.requestId,
        excludeProviderJobId: providerJobId,
        submittedAtIso,
        flowProjectId: resolvedFlowProjectId,
      })
      : { claimedMediaIds: new Set<string>(), priorMediaIds: new Set<string>() }

    const otherUncertainSameKindCount = needsProjectInspection
      ? aiStudioRepository
        .listCostLedgerByRun(input.ledgerEntry.runId)
        .filter(
          (e) =>
            e.requestId !== input.ledgerEntry.requestId &&
            e.toolName === input.ledgerEntry.toolName &&
            e.status === 'uncertain_needs_reconciliation',
        ).length
      : 0

    const expectedRemoteMediaId =
      typeof existingMeta.remoteMediaId === 'string' && existingMeta.remoteMediaId.trim()
        ? existingMeta.remoteMediaId.trim()
        : null

    const classification = classifyRemoteFlowJobFromProjectInspection({
      expectedKind: isVideo ? 'video' : 'image',
      providerJobId,
      submittedAtIso,
      isLowerPriority,
      remoteJob,
      flowPilotNotFound,
      flowProjectId: resolvedFlowProjectId,
      scenePrompt,
      startFrameFileName: resolvedStartFrame,
      expectedRemoteMediaId,
      claimedMediaIds,
      priorMediaIds,
      otherUncertainSameKindCount,
      inspection,
      graceWindowOverrideMs: this.deps.remoteReconciliationGraceOverrideMs,
    })

    const persistMetaPatch: Record<string, unknown> = {
      ...(resolvedFlowProjectId ? { flowProjectId: resolvedFlowProjectId } : {}),
      ...(resolvedFlowProjectUrl ? { flowProjectUrl: resolvedFlowProjectUrl } : {}),
      ...(resolvedStartFrame ? { startFrameFileName: resolvedStartFrame } : {}),
      ...(submittedAtIso ? { submittedAt: submittedAtIso } : {}),
      reconciliationState: classification.state as RemoteFlowJobReconciliationState,
      reconciliationReasonCode: classification.reasonCode,
      reconciliationSummary: classification.summary,
      reconciliationAttempts: nextAttempts,
      reconciledAt: checkedAt,
      ...(classification.matchedMediaId ? { remoteMediaId: classification.matchedMediaId } : {}),
      ...(remoteJob ? { remoteStatus: remoteJob.status } : {}),
      ...(remoteJob?.errorMessage ? { remoteErrorMessage: remoteJob.errorMessage } : {}),
    }

    if (
      classification.state === 'processing' &&
      classification.reasonCode === 'REMOTE_JOB_RUNNING_IN_FLOWPILOT' &&
      remoteJob
    ) {
      await withSerializedDbMutation(() => {
        aiStudioRepository.updateCostLedgerEntryStatus({
          requestId: input.ledgerEntry.requestId,
          status: input.ledgerEntry.status,
          providerJobId,
          metadataPatch: persistMetaPatch,
        })
      })
      return {
        outcome: 'still_running',
        reconciliationState: 'processing',
        providerJobId,
        flowProjectId: resolvedFlowProjectId,
        flowProjectUrl: resolvedFlowProjectUrl,
        startFrameFileName: resolvedStartFrame,
        remoteJob,
        summary: classification.summary,
      }
    }

    if (classification.state === 'processing') {
      await withSerializedDbMutation(() => {
        aiStudioRepository.updateCostLedgerEntryStatus({
          requestId: input.ledgerEntry.requestId,
          status: 'uncertain_needs_reconciliation',
          actualCredits: null,
          errorCode: 'FLOW_GENERATION_TIMEOUT_EXISTS_IN_FLOW',
          metadataPatch: persistMetaPatch,
        })
      })
      return {
        outcome: 'processing_in_flow',
        reconciliationState: 'processing',
        providerJobId,
        flowProjectId: resolvedFlowProjectId,
        flowProjectUrl: resolvedFlowProjectUrl,
        startFrameFileName: resolvedStartFrame,
        supportsProjectInspection,
        summary: classification.summary,
        errorMessage: classification.summary,
      }
    }

    if (classification.state === 'completed') {
      await withSerializedDbMutation(() => {
        aiStudioRepository.updateCostLedgerEntryStatus({
          requestId: input.ledgerEntry.requestId,
          status: input.ledgerEntry.status,
          providerJobId,
          metadataPatch: persistMetaPatch,
        })
      })
      if (classification.source === 'flowpilot_job' && remoteJob) {
        return {
          outcome: 'ready_for_download',
          reconciliationState: 'completed',
          providerJobId,
          flowProjectId: resolvedFlowProjectId,
          flowProjectUrl: resolvedFlowProjectUrl,
          startFrameFileName: resolvedStartFrame,
          remoteJob,
          recoveredRemoteMediaId: classification.matchedMediaId ?? null,
          recoverySource: 'flowpilot_job',
          summary: classification.summary,
        }
      }
      const recoveredMediaId = classification.matchedMediaId ?? ''
      const recoveredSyntheticJob: FlowProviderJobResult = {
        externalJobId: providerJobId,
        status: 'completed',
        creditsUsed:
          typeof remoteJob?.creditsUsed === 'number'
            ? remoteJob.creditsUsed
            : input.ledgerEntry.reservedCredits,
        modelUsed: modelStr,
        flowProjectId: resolvedFlowProjectId,
        assets: [
          {
            id: recoveredMediaId,
            uri: resolvedFlowProjectId
              ? `flow-project://${resolvedFlowProjectId}/media/${recoveredMediaId}`
              : `flow-media://${recoveredMediaId}`,
            mimeType: isVideo ? 'video/mp4' : 'image/png',
            fileName: classification.matchedMedia?.title || undefined,
            metadata: {
              mediaId: recoveredMediaId,
              flowProjectId: resolvedFlowProjectId,
              recoveredFromGoogleFlowProject: true,
              modelUsed: modelStr,
            },
          },
        ],
      }
      return {
        outcome: 'ready_for_download',
        reconciliationState: 'completed',
        providerJobId,
        flowProjectId: resolvedFlowProjectId,
        flowProjectUrl: resolvedFlowProjectUrl,
        startFrameFileName: resolvedStartFrame,
        remoteJob: recoveredSyntheticJob,
        recoveredRemoteMediaId: recoveredMediaId,
        recoverySource: 'google_flow_project_media',
        summary: classification.summary,
      }
    }

    if (classification.state === 'not_found') {
      await withSerializedDbMutation(() => {
        aiStudioRepository.updateCostLedgerEntryStatus({
          requestId: input.ledgerEntry.requestId,
          status: 'released',
          actualCredits: 0,
          ...(isVideo ? { generatedVideosCount: 0 } : { generatedImagesCount: 0 }),
          errorCode: 'FLOW_REMOTE_JOB_CONFIRMED_NOT_FOUND',
          metadataPatch: {
            ...persistMetaPatch,
            reconciledNotFoundAt: checkedAt,
          },
        })
      })
      if (input.jobId) {
        const jobManager = this.deps.asyncJobManager ?? defaultAiStudioAsyncJobManager
        await jobManager
          .failJob({
            jobId: input.jobId,
            errorCode: 'FLOW_REMOTE_JOB_CONFIRMED_NOT_FOUND',
            errorMessage: classification.summary,
            providerJobId,
          })
          .catch(() => undefined)
      }
      return {
        outcome: 'not_found_released',
        reconciliationState: 'not_found',
        providerJobId,
        flowProjectId: resolvedFlowProjectId,
        flowProjectUrl: resolvedFlowProjectUrl,
        startFrameFileName: resolvedStartFrame,
        summary: classification.summary,
        errorMessage: classification.summary,
      }
    }

    if (classification.state === 'definitively_failed') {
      const errCode =
        remoteJob?.status === 'cancelled'
          ? 'FLOW_REMOTE_JOB_CANCELLED'
          : 'FLOW_REMOTE_JOB_FAILED'
      await withSerializedDbMutation(() => {
        aiStudioRepository.updateCostLedgerEntryStatus({
          requestId: input.ledgerEntry.requestId,
          status: 'released',
          actualCredits: 0,
          ...(isVideo ? { generatedVideosCount: 0 } : { generatedImagesCount: 0 }),
          errorCode: errCode,
          metadataPatch: persistMetaPatch,
        })
      })
      if (input.jobId) {
        const jobManager = this.deps.asyncJobManager ?? defaultAiStudioAsyncJobManager
        await jobManager
          .failJob({
            jobId: input.jobId,
            errorCode: errCode,
            errorMessage: classification.summary,
            providerJobId,
          })
          .catch(() => undefined)
      }
      return {
        outcome: 'failed_released',
        reconciliationState: 'definitively_failed',
        providerJobId,
        flowProjectId: resolvedFlowProjectId,
        flowProjectUrl: resolvedFlowProjectUrl,
        startFrameFileName: resolvedStartFrame,
        summary: classification.summary,
        errorMessage: classification.summary,
      }
    }

    const rawErr = remoteJob?.errorMessage ?? classification.summary
    await withSerializedDbMutation(() => {
      aiStudioRepository.updateCostLedgerEntryStatus({
        requestId: input.ledgerEntry.requestId,
        status: 'uncertain_needs_reconciliation',
        actualCredits: null,
        errorCode: 'FLOW_GENERATION_TIMEOUT_EXISTS_IN_FLOW',
        metadataPatch: persistMetaPatch,
      })
    })
    return {
      outcome: 'timed_out_remote_exists',
      reconciliationState: 'indeterminate',
      providerJobId,
      flowProjectId: resolvedFlowProjectId,
      flowProjectUrl: resolvedFlowProjectUrl,
      startFrameFileName: resolvedStartFrame,
      supportsProjectInspection,
      summary: classification.summary,
      errorMessage:
        `Job remoto ${providerJobId} excedeu 30 min no FlowPilot e aguarda confirmação no Google Flow (não duplicado automaticamente): ${rawErr}`,
    }
  }

  private getServiceManager() {
    if (this.deps.serviceManager) return this.deps.serviceManager
    return new FlowPilotServiceManager({
      resolveNode: () => resolveNodeRuntimeWithCompatHook(),
    })
  }

  private runtimeSceneFrameQc: SceneFrameVisualQcEvaluator | null | undefined = undefined

  /** Injeta avaliador QC multimodal roteado pelo diretor de IA da produção sem recriar o serviço. */
  setRuntimeSceneFrameQc(evaluator: SceneFrameVisualQcEvaluator | null | undefined): void {
    this.runtimeSceneFrameQc = evaluator
  }

  private getSceneFrameQc(): SceneFrameVisualQcEvaluator | null {
    if (this.deps.sceneFrameQc === null) return null
    if (this.deps.sceneFrameQc) return this.deps.sceneFrameQc
    if (this.runtimeSceneFrameQc !== undefined) return this.runtimeSceneFrameQc
    return defaultReferenceVisualQcService
  }

  private async hasSelectorCompatActive(): Promise<boolean> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 2_500)
    try {
      const base = this.getHttpUrl().replace(/\/+$/, '')
      const res = await fetch(`${base}/health`, { method: 'GET', signal: controller.signal })
      if (!res.ok) return false
      return res.headers.get(FLOWPILOT_COMPAT_HEADER_NAME) === getDefaultFlowCompatStore().getActiveRevision()
    } catch {
      return false
    } finally {
      clearTimeout(timer)
    }
  }

  private async ensureCompatibleFlowPilot(
    provider: FlowPilotHttpProvider,
    verifyDomSelectors = true,
    opts?: { allowBusyRemoteJob?: boolean; forceSelftest?: boolean; skipSelftest?: boolean },
  ): Promise<
    | {
        ok: true
        revision: string
        version: string | null
        health: { ok: boolean; version: string | null } | null
        selftestDeferredDueToBusyJob?: boolean
      }
    | { ok: false; code: string; message: string }
  > {
    const compatStore = getDefaultFlowCompatStore()
    const persistentBlock = compatStore.isBlocked()
    if (persistentBlock) {
      return {
        ok: false,
        code: 'FLOW_COMPAT_BLOCKED_PERSISTENT',
        message: `Integração com o Google Flow bloqueada por incompatibilidade persistente desde ${persistentBlock.since} (${persistentBlock.reason}).`,
      }
    }
    const expectedRevision = compatStore.getActiveRevision()
    const mgr = this.getServiceManager()
    const httpUrl = this.getHttpUrl()
    const scope = this.getPreflightScope(provider)

    // Colapsa múltiplas chamadas GET /health (isHealthy + hasSelectorCompatActive + getHealth) em UMA única consulta.
    let health: Awaited<ReturnType<FlowPilotHttpProvider['getHealth']>> | null = null
    let healthy = false
    if (typeof provider.getHealth === 'function') {
      try {
        health = await provider.getHealth()
        healthy = Boolean(health?.ok)
      } catch {
        health = null
        healthy = false
      }
    } else {
      healthy = await mgr.isHealthy(httpUrl)
    }

    const hookVersionOutdated = Boolean(
      !this.deps.provider &&
        health &&
        typeof health.atlasCompat?.hookVersion === 'string' &&
        health.atlasCompat.hookVersion !== FLOWPILOT_COMPAT_HOOK_VERSION,
    )
    if (
      healthy &&
      !this.deps.serviceManager &&
      resolveSelectorCompatRegisterPath() &&
      ((health ? health.compatHeader !== expectedRevision : !(await this.hasSelectorCompatActive())) ||
        hookVersionOutdated) &&
      mgr.stopService &&
      // Nunca derruba jobs de outra produção/perfil para trocar o hook de compatibilidade.
      (await isFlowPilotProvablyIdle(this.getProvider() as unknown as FlowPilotJobListerLike))
    ) {
      const { token } = resolveFlowPilotToken()
      await mgr.stopService({ httpUrl, token }).catch(() => undefined)
      healthy = false
      health = null
    }
    let startedNow = false
    if (!healthy) {
      const startRes = await mgr.ensureStarted({ httpUrl, timeoutMs: 45_000 })
      if (!startRes.started && !startRes.alreadyRunning) {
        return {
          ok: false,
          code: 'FLOWPILOT_START_FAILED',
          message: startRes.error || 'Não foi possível iniciar o FlowPilot com hook compatível.',
        }
      }
      startedNow = Boolean(startRes.started)
      if (!health && typeof provider.getHealth === 'function') {
        health = await provider.getHealth().catch(() => null)
      }
    }

    observeFlowPilotInstance(scope, {
      version: health?.version ?? null,
      startedNow,
    })

    if (health) {
      const structuralCompat = evaluateFlowPilotCompatibility({
        flowPilotVersion: health.version,
        compatHeaderValue: health.compatHeader ?? null,
        expectedRevision,
        compatDiagnostics: health.atlasCompat ?? null,
        selftestReport: null,
      })
      if (!structuralCompat.compatible) {
        const errCode = structuralCompat.errorCode ?? 'FLOWPILOT_COMPAT_HOOK_INACTIVE'
        invalidateFlowPreflightForError(errCode, null, structuralCompat.message)
        return {
          ok: false,
          code: errCode,
          message: structuralCompat.message,
        }
      }

      // Cache de selftest unificado com GATE (`${version}|${compatRevision}`, TTL 30 min compartilhado com REF).
      const selftestCacheKey = `${health.version ?? 'unknown'}|${expectedRevision || 'none'}`
      const selftestCacheValid = !opts?.forceSelftest && isFlowSelftestPassCached(selftestCacheKey)

      let selftest: FlowPilotSelftestReport | null = null
      if (
        verifyDomSelectors &&
        !opts?.skipSelftest &&
        !selftestCacheValid &&
        typeof provider.runSelftest === 'function'
      ) {
        const maxSelftestAttempts = 3
        for (let attempt = 1; attempt <= maxSelftestAttempts; attempt += 1) {
          try {
            selftest = await provider.runSelftest()
          } catch (stErr) {
            if (isFlowSessionBusyError(stErr)) {
              selftest = {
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
              const isTransient =
                /abort|timeout|timed?\s*out|excedeu\s+o\s+tempo\s+limite|fetch\s+failed|econnrefused|econnreset|socket|502|503|504/i.test(
                  stMsg,
                )
              if (isTransient) {
                selftest = {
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
          if (selftest.passed || selftest.busyWithRunningJob) break
          const isRetryableSelftest = Boolean(selftest.transientError)
          if (!isRetryableSelftest || attempt >= maxSelftestAttempts) break
          const backoffMs = 1_500 * attempt
          await new Promise((r) => setTimeout(r, backoffMs))
        }
      }

      if (selftest?.passed) {
        markFlowSelftestPass(selftestCacheKey)
      }

      const compat = evaluateFlowPilotCompatibility({
        flowPilotVersion: health.version,
        compatHeaderValue: health.compatHeader ?? null,
        expectedRevision,
        compatDiagnostics: health.atlasCompat ?? null,
        selftestReport: selftest,
      })

      if (!compat.compatible) {
        // HTTP 409 `job_running` no `/selftest` NÃO é incompatibilidade DOM:
        // se o hook estrutural em `/health` já está saudável e o chamador permite fila concorrente (ou selftest já passou), libera com segurança!
        if (
          compat.errorCode === 'FLOW_SESSION_BUSY' &&
          (opts?.allowBusyRemoteJob || isFlowSelftestPassCached(selftestCacheKey))
        ) {
          return {
            ok: true,
            revision: health.compatHeader ?? FLOWPILOT_COMPAT_HEADER_VALUE,
            version: health.version ?? null,
            health: { ok: health.ok, version: health.version },
            selftestDeferredDueToBusyJob: true,
          }
        }
        const errCode = compat.errorCode ?? 'GOOGLE_FLOW_DOM_SELECTOR_INCOMPATIBLE'
        if (errCode !== 'FLOW_SESSION_BUSY' && errCode !== 'FLOW_SELFTEST_TRANSIENT_ERROR') {
          invalidateFlowPreflightForError(errCode, null, compat.message)
        }
        return {
          ok: false,
          code: errCode,
          message: compat.message,
        }
      }
      return {
        ok: true,
        revision: health.compatHeader ?? FLOWPILOT_COMPAT_HEADER_VALUE,
        version: health.version ?? null,
        health: { ok: health.ok, version: health.version },
      }
    }

    return {
      ok: true,
      revision: expectedRevision || FLOWPILOT_COMPAT_HEADER_VALUE,
      version: null,
      health: null,
    }
  }

  /**
   * Auditoria e preparação determinística (somente leitura) dos ingredientes, hashes,
   * aliases `[tag]` e bloqueios preventivos para geração de frame inicial de qualquer cena.
   * Reutilizada diretamente por `generateSceneInitialFrame` (fonte única da verdade) e
   * disponível para inspeção prévia sem disparar rede, navegador ou consumo de créditos.
   */
  prepareSceneFrameDispatchPlan(input: {
    ownerUserId: string
    projectId: string
    runId: string
    sceneNumber: number
    sceneId: string
    prompt: string
    pertinentRefIds?: string[]
    sceneCategory?: 'VOCAL_PERFORMANCE' | 'INSTRUMENTAL_PERFORMANCE' | 'NARRATIVE_BROLL'
    participants?: string[]
    instruments?: string[]
    includeCharacterSheet?: boolean
    maxIngredients?: number
    allowPilotQcDelegation?: boolean
    approvalId?: string
    isolatedWorkspaceVerified?: boolean
    requireArtistRegistryProfile?: boolean
    allowStandaloneWithoutGraph?: boolean
  }): SceneFrameDispatchPlanResult {
    const project = this.resolveFlowTargetProject(input.projectId)
    if (!project) {
      return {
        allowed: false,
        status: 'fatal_error',
        errorCode: 'PROJECT_NOT_FOUND',
        message: 'Projeto não encontrado.',
      }
    }

    const existingGraphRecord = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)
    const canUseSyntheticStandaloneGraph =
      !existingGraphRecord &&
      input.allowStandaloneWithoutGraph === true &&
      input.sceneCategory === 'NARRATIVE_BROLL' &&
      (!input.pertinentRefIds || input.pertinentRefIds.length === 0)
    if (!existingGraphRecord && !canUseSyntheticStandaloneGraph) {
      return {
        allowed: false,
        status: 'fatal_error',
        errorCode: 'VISUAL_DEPENDENCY_GRAPH_MISSING',
        message: 'Grafo visual não encontrado para esta execução.',
      }
    }
    const graphRecord: NonNullable<ReturnType<typeof aiStudioRepository.getVisualDependencyGraph>> =
      existingGraphRecord ?? {
        graph: {
          projectId: input.projectId,
          runId: input.runId,
          schemaVersion: '1.0.0',
          nodes: {},
          scenes: {},
          updatedAt: new Date().toISOString(),
        },
        flowProjectId: null,
        flowProjectTitle: null,
        updatedAt: new Date().toISOString(),
      }

    // 1. Resolver metadados e referências vinculadas da cena no SQLite (`ai_studio_scenes`), mesmo se o chamador omitiu `pertinentRefIds`!
    const allStoryboardScenes = aiStudioRepository.listStoryboardScenes(input.runId, input.ownerUserId)
    const storyboardScene =
      allStoryboardScenes.find((s) => s.sceneNumber === input.sceneNumber) ??
      allStoryboardScenes.find(
        (s) => String(s.attributes?.sceneId ?? '').trim().toLowerCase() === input.sceneId.trim().toLowerCase(),
      ) ??
      null
    const sceneAttrs = (storyboardScene?.attributes ?? {}) as Record<string, unknown>

    const rawStoryboardCategory = String(sceneAttrs.category ?? '').trim().toUpperCase()
    const storyboardCategory:
      | 'VOCAL_PERFORMANCE'
      | 'INSTRUMENTAL_PERFORMANCE'
      | 'NARRATIVE_BROLL'
      | undefined =
      input.sceneCategory ??
      (rawStoryboardCategory === 'VOCAL_PERFORMANCE' ||
        rawStoryboardCategory === 'INSTRUMENTAL_PERFORMANCE' ||
        rawStoryboardCategory === 'NARRATIVE_BROLL'
        ? rawStoryboardCategory
        : storyboardScene
          ? storyboardScene.sceneKind === 'broll'
            ? 'NARRATIVE_BROLL'
            : storyboardScene.requiresLipSync
              ? 'VOCAL_PERFORMANCE'
              : 'INSTRUMENTAL_PERFORMANCE'
          : undefined)

    const participants =
      input.participants && input.participants.length > 0
        ? input.participants
        : asStringList(sceneAttrs.participants)
    const instruments =
      input.instruments && input.instruments.length > 0
        ? input.instruments
        : asStringList(sceneAttrs.instruments)
    const dbRefIds = asStringList(sceneAttrs.referenceIds)
    const graphSceneRefIds = graphRecord.graph.scenes?.[input.sceneId]?.requiredRefIds ?? []
    const explicitRefIds = (input.pertinentRefIds ?? []).map((s) => s.trim()).filter(Boolean)

    const mergedRefIds: string[] = []
    for (const id of [...explicitRefIds, ...dbRefIds, ...graphSceneRefIds]) {
      if (id && !mergedRefIds.includes(id)) {
        mergedRefIds.push(id)
      }
    }

    const effectivePrompt = input.prompt?.trim() || storyboardScene?.flowPrompt?.trim() || ''
    if (!effectivePrompt || effectivePrompt.length < 10) {
      return {
        allowed: false,
        status: 'fatal_error',
        errorCode: 'INVALID_SCENE_PROMPT',
        message: `Prompt ausente ou muito curto para gerar o frame da cena "${input.sceneId}".`,
      }
    }

    // 2. Sincronizar raízes permanentes do cadastro oficial do artista (in-memory; persistido em generateSceneInitialFrame)
    const selectedArtistProfile = project.channelId
      ? aiStudioRepository.getArtistProfileByChannel(project.channelId, input.ownerUserId)
      : null
    const syncedRoots = syncPermanentIdentityRootsInGraph(graphRecord.graph, selectedArtistProfile)

    const pilotDelegationEnabled = Boolean(
      input.allowPilotQcDelegation && input.isolatedWorkspaceVerified && input.approvalId,
    )

    // 3. Validar prontidão, existência em disco e aprovação de TODAS as referências vinculadas à cena
    let boundRefs: BoundSceneReferenceToken[] = []
    if (graphRecord.graph.scenes?.[input.sceneId]) {
      const readiness = checkSceneGenerationReadiness(graphRecord.graph, {
        sceneId: input.sceneId,
        pertinentRefIds: mergedRefIds.length > 0 ? mergedRefIds : undefined,
        includeCharacterSheetWhenPertinent: input.includeCharacterSheet ?? true,
        fileExistsFn: (p) => fs.existsSync(p),
        pilotQcDelegation: {
          enabled: pilotDelegationEnabled,
          authorizationId: input.approvalId ?? '',
          isolatedWorkspaceVerified: Boolean(input.isolatedWorkspaceVerified),
        },
      })
      if (!readiness.ready) {
        return {
          allowed: false,
          status: 'needs_approval',
          errorCode: readiness.errorCode ?? 'SCENE_REFERENCES_NOT_READY',
          message: readiness.message,
          data: { unapprovedOrMissingRefIds: readiness.unapprovedOrMissingRefIds },
        }
      }

      // 2.4: Revalidar a integridade SHA-256 de disco de cada referência vinculada ANTES do
      // planejamento prosseguir. `checkSceneGenerationReadiness` só comprova existência em disco;
      // um arquivo alterado após aprovação precisa ser bloqueado aqui, com erro estruturado permanente.
      for (const token of readiness.boundReferences) {
        if (!token.currentSha256ForComparison) continue
        const liveSha = sha256OfFileCached(token.localPath).sha256
        if (liveSha !== token.currentSha256ForComparison) {
          return {
            allowed: false,
            status: 'conflict',
            errorCode: 'UPSTREAM_SOURCE_HASH_MISMATCH',
            message:
              `A referência "${token.refId}" da cena ${input.sceneId} foi alterada em disco após a aprovação ` +
              `(hash aprovado ${token.currentSha256ForComparison.slice(0, 12)}… × hash atual ${liveSha.slice(0, 12)}…). ` +
              `É necessária nova aprovação visual humana; o arquivo modificado NÃO substitui a referência aprovada.`,
            data: {
              refId: token.refId,
              localPath: token.localPath,
              expectedSha256: token.currentSha256ForComparison,
              actualSha256: liveSha,
            },
          }
        }
      }
      boundRefs = readiness.boundReferences
    } else {
      for (const refId of mergedRefIds) {
        const node = graphRecord.graph.nodes[refId]
        if (!node || !node.currentLocalPath || !fs.existsSync(node.currentLocalPath)) {
          return {
            allowed: false,
            status: 'needs_approval',
            errorCode: 'REFERENCE_NOT_GENERATED',
            message: `Referência obrigatória "${refId}" ausente em disco para a cena ${input.sceneId}.`,
            data: { missingRefId: refId },
          }
        }
        if (node.status === 'revision_required' || node.status === 'rejected' || node.staleUpstream) {
          return {
            allowed: false,
            status: 'needs_approval',
            errorCode: 'UPSTREAM_REFERENCE_STALE_OR_REVISION_REQUIRED',
            message: `Referência "${refId}" está sinalizada para revisão ou desatualizada para a cena ${input.sceneId}.`,
            data: { staleRefId: refId },
          }
        }
        const isPermanent =
          node.nodeKind === 'permanent_singer_identity' ||
          node.nodeKind === 'permanent_band_identity' ||
          node.status === 'permanent_registered'
        const approvedForProd = isReferenceApprovedForProduction(node)
        const pilotOk =
          !approvedForProd &&
          pilotDelegationEnabled &&
          Boolean(node.pilotQcAcceptance?.accepted) &&
          node.pilotQcAcceptance?.criticalDefectsCount === 0 &&
          node.pilotQcAcceptance?.verifiedSha256 === node.currentSha256 &&
          node.pilotQcAcceptance?.authorizationId === input.approvalId
        if (!approvedForProd && !pilotOk) {
          return {
            allowed: false,
            status: 'needs_approval',
            errorCode: 'REFERENCE_AWAITING_HUMAN_VISUAL_APPROVAL',
            message: `Referência "${refId}" aguarda aprovação visual humana (ou aprovação autônoma da IA válida).`,
            data: { unapprovedRefId: refId },
          }
        }
        // 2.4: mesmo bloqueio de integridade no caminho fallback (sem cena no grafo): conteúdo
        // alterado pós-aprovação nunca prossegue, mesmo com arquivo existente e autorizado.
        if (node.currentSha256?.trim()) {
          const liveSha = sha256OfFileCached(node.currentLocalPath).sha256
          if (liveSha !== node.currentSha256.trim()) {
            return {
              allowed: false,
              status: 'conflict',
              errorCode: 'UPSTREAM_SOURCE_HASH_MISMATCH',
              message:
                `A referência "${refId}" da cena ${input.sceneId} foi alterada em disco após a aprovação ` +
                `(hash aprovado ${node.currentSha256.trim().slice(0, 12)}… × hash atual ${liveSha.slice(0, 12)}…). ` +
                `É necessária nova aprovação visual humana; o arquivo modificado NÃO substitui a referência aprovada.`,
              data: {
                refId,
                localPath: node.currentLocalPath,
                expectedSha256: node.currentSha256.trim(),
                actualSha256: liveSha,
              },
            }
          }
        }
        const resolvedSha =
          node.currentSha256?.trim() || sha256OfFileCached(node.currentLocalPath).sha256
        boundRefs.push({
          refId: node.refId,
          bracketTag: node.bracketTag ?? `[${node.refId}]`,
          nodeKind: node.nodeKind,
          localPath: node.currentLocalPath,
          sha256: resolvedSha,
          version: node.currentVersion,
          visuallyApprovedByHuman: node.visuallyApprovedByHuman || isPermanent,
          ...(node.autoApprovedByVisualQc ? { approvedByAutonomousAiQc: true } : {}),
          ...(pilotOk && !approvedForProd ? { pilotQcAcceptedOnly: true } : {}),
        })
      }
    }

    const placementContext = {
      visualBible: aiStudioRepository.getLatestVisualBible?.(input.runId),
      format: aiStudioRepository.listConcepts?.(input.runId)?.find((c) => c.status === 'approved')?.format,
      spatialPosition: String(sceneAttrs.spatialPosition ?? ''),
    }
    const preselectionStagePlacement = resolveStagePlacementMode({
      ...placementContext,
      prompt: effectivePrompt,
      narrative: storyboardCategory === 'NARRATIVE_BROLL',
    })
    // 4. Reutilizar exatamente a mesma hierarquia oficial de ingredientes das referências visuais
    const sceneIngredientSelection = selectFlowIngredientsWithHierarchy({
      targetKind: 'scene_frame',
      targetRefId: input.sceneId,
      graph: graphRecord.graph,
      artistProfile: selectedArtistProfile,
      rawUpstreamSources: boundRefs.map((r) => ({
        sourceRefId: r.refId,
        sourceNodeKind: r.nodeKind,
        localPath: r.localPath,
        sha256: r.sha256,
        version: r.version,
        uploadRightsConsented: true,
      })),
      promptText: effectivePrompt,
      sceneCategory: storyboardCategory,
      stagePlacementRequired: preselectionStagePlacement === 'required',
      participants,
      instruments,
      maxIngredients: input.maxIngredients ?? DEFAULT_FLOW_IMAGE_MAX_INGREDIENTS,
      fileExistsFn: (p) => fs.existsSync(p),
    })

    const resolvedSceneCategory: SceneIngredientCategory =
      sceneIngredientSelection.resolvedSceneCategory ?? 'broll'
    const mandatoryAudit: SceneMandatoryIngredientAudit =
      sceneIngredientSelection.mandatoryAudit ?? {
        category: resolvedSceneCategory,
        passed: sceneIngredientSelection.selected.length > 0,
        requiresVisualIdentity: resolvedSceneCategory !== 'broll',
        checks: [],
        missingRequirements:
          sceneIngredientSelection.selected.length === 0
            ? ['Nenhum ingrediente visual selecionado para a cena.']
            : [],
      }

    // 5. BLOQUEIO PREVENTIVO: proibido gerar somente por texto quando há identidade visual obrigatória ou referências ausentes!
    if (mandatoryAudit.requiresVisualIdentity && sceneIngredientSelection.selected.length === 0) {
      return {
        allowed: false,
        status: 'needs_approval',
        errorCode: 'TEXT_ONLY_PERFORMANCE_GENERATION_FORBIDDEN',
        message: `Geração bloqueada para a cena ${input.sceneId} (${resolvedSceneCategory}): geração somente por texto é proibida em cenas que exigem identidade visual. Nenhum ingrediente visual válido foi carregado.`,
        data: {
          sceneCategory: resolvedSceneCategory,
          linkedRefIdsInDb: mergedRefIds,
          mandatoryAudit,
        },
      }
    }

    if (mergedRefIds.length > 0 && sceneIngredientSelection.selected.length === 0) {
      return {
        allowed: false,
        status: 'needs_approval',
        errorCode: 'SCENE_LINKED_REFERENCES_NOT_RESOLVED',
        message: `Geração bloqueada para a cena ${input.sceneId}: havia ${mergedRefIds.length} referência(s) vinculada(s) no banco (${mergedRefIds.join(', ')}), mas 0 ingrediente(s) foram resolvidos para envio ao Google Flow.`,
        data: {
          sceneCategory: resolvedSceneCategory,
          linkedRefIdsInDb: mergedRefIds,
          mandatoryAudit,
        },
      }
    }

    if (!mandatoryAudit.passed) {
      return {
        allowed: false,
        status: 'needs_approval',
        errorCode: 'MANDATORY_SCENE_REFERENCE_MISSING',
        message: `Geração bloqueada antes da submissão para a cena ${input.sceneId} (${resolvedSceneCategory}): referência(s) obrigatória(s) ausente(s) ou não aprovada(s) — ${mandatoryAudit.missingRequirements.join(' | ')}`,
        data: {
          sceneCategory: resolvedSceneCategory,
          linkedRefIdsInDb: mergedRefIds,
          missingRequirements: mandatoryAudit.missingRequirements,
          mandatoryAudit,
        },
      }
    }

    // 6. Validação de vinculação ao artista selecionado e bloqueio contra contaminação cruzada
    const otherArtistProfiles = aiStudioRepository
      .listAllArtistProfiles(input.ownerUserId)
      .filter((p) => !project.channelId || p.channelId !== project.channelId)
    const sceneNeedsSinger =
      resolvedSceneCategory === 'singer_solo' ||
      resolvedSceneCategory === 'singer_with_band' ||
      sceneIngredientSelection.selected.some(
        (r) =>
          r.sourceNodeKind === 'permanent_singer_identity' ||
          r.sourceNodeKind === 'singer_wardrobe' ||
          r.sourceNodeKind === 'singer_character_sheet' ||
          r.ingredientType.startsWith('singer_'),
      )
    const sceneNeedsBand =
      resolvedSceneCategory === 'musician_solo' ||
      resolvedSceneCategory === 'band_full' ||
      resolvedSceneCategory === 'singer_with_band' ||
      sceneIngredientSelection.selected.some(
        (r) =>
          r.sourceNodeKind === 'permanent_band_identity' ||
          r.sourceNodeKind === 'musician_wardrobe' ||
          r.sourceNodeKind === 'band_ensemble' ||
          r.ingredientType === 'band_sheet_consolidated' ||
          r.ingredientType.startsWith('musician_'),
      )
    const hasGraphFallbackForScene =
      !selectedArtistProfile && !input.requireArtistRegistryProfile && sceneIngredientSelection.selected.length > 0

    const sceneBindingCheck = validateArtistBindingForImageGeneration({
      selectedChannelId: project.channelId ?? null,
      selectedArtistProfile,
      otherArtistProfiles,
      targetKind: 'scene_frame',
      requiresSingerIdentity: sceneNeedsSinger && !hasGraphFallbackForScene,
      requiresBandIdentity: sceneNeedsBand && !hasGraphFallbackForScene,
      candidateIngredientPaths: sceneIngredientSelection.selected.map((r) => r.localPath),
      promptText: effectivePrompt,
      fileExistsFn: (p) => fs.existsSync(p),
    })

    if (!sceneBindingCheck.allowed) {
      return {
        allowed: false,
        status:
          sceneBindingCheck.errorCode === 'CROSS_ARTIST_REFERENCE_CONTAMINATION_BLOCKED'
            ? 'conflict'
            : 'needs_approval',
        errorCode: sceneBindingCheck.errorCode ?? 'MANDATORY_ARTIST_REFERENCE_MISSING',
        message: sceneBindingCheck.message,
        data: {
          missingReferences: sceneBindingCheck.missingReferences,
          contaminatedPaths: sceneBindingCheck.contaminatedPaths,
          channelId: project.channelId ?? null,
        },
      }
    }

    // 7. Conferir integridade SHA-256 em disco de CADA ingrediente selecionado (idêntico a FlowReferenceGenerationService)
    const preparedIngredients: PreparedSceneFrameIngredient[] = []
    const seenSha = new Set<string>()
    for (const sel of sceneIngredientSelection.selected) {
      if (!fs.existsSync(sel.localPath)) {
        return {
          allowed: false,
          status: 'needs_approval',
          errorCode: 'MANDATORY_SCENE_REFERENCE_MISSING',
          message: `Arquivo de ingrediente "${sel.fileName}" (${sel.refId}) não encontrado em disco.`,
          data: { missingRefId: sel.refId, localPath: sel.localPath },
        }
      }
      const diskSha = sha256OfFileCached(sel.localPath).sha256
      if (sel.expectedSha256 && diskSha !== sel.expectedSha256) {
        return {
          allowed: false,
          status: 'conflict',
          errorCode: 'UPSTREAM_SOURCE_HASH_MISMATCH',
          message: `O arquivo de referência "${sel.fileName}" (${sel.refId}) foi modificado em disco (hash esperado ${sel.expectedSha256.slice(0, 12)}, atual ${diskSha.slice(0, 12)}).`,
          data: { refId: sel.refId, expectedSha256: sel.expectedSha256, actualSha256: diskSha },
        }
      }
      if (seenSha.has(diskSha)) continue
      seenSha.add(diskSha)
      const normalizedNodeKind: VisualReferenceNodeKind =
        sel.sourceNodeKind === 'official_artist_asset'
          ? sel.ingredientType.startsWith('singer_')
            ? 'permanent_singer_identity'
            : sel.ingredientType === 'official_instrument' || sel.ingredientType === 'official_microphone'
              ? 'vehicle_or_prop'
              : 'permanent_band_identity'
          : sel.sourceNodeKind
      preparedIngredients.push({
        ...sel,
        diskSha256: diskSha,
        normalizedNodeKind,
      })
    }

    // 8. Engenharia de prompt com aliases reais `[tag]` correspondentes aos ingredientes carregados
    // Hierarquia de identidade: cena com cantor e/ou músicos recebe a trava da CharacterSheet/BandSheet oficial antes de tudo.
    const promptPrepStartMs = Date.now()
    let identityLockedPrompt = sceneNeedsSinger
      ? applySingerIdentityLock(effectivePrompt, {
          stageName: selectedArtistProfile?.stageName || 'The singer',
          traits: process.env.VITEST ? null : defaultSingerIdentityTraitsService.getCachedTraitsSync(selectedArtistProfile),
        })
      : effectivePrompt
    if (
      (resolvedSceneCategory === 'band_full' ||
        resolvedSceneCategory === 'musician_solo' ||
        resolvedSceneCategory === 'singer_with_band') &&
      (selectedArtistProfile?.bandMembers?.length ?? 0) > 0
    ) {
      const allMembers = selectedArtistProfile!.bandMembers
      const participantTokens = (participants ?? []).map((p) => p.toLowerCase())
      const matchedMembers =
        participantTokens.length > 0
          ? allMembers.filter((m) =>
              participantTokens.some((tok) => tok.includes(m.name.toLowerCase()) || m.name.toLowerCase().includes(tok)),
            )
          : []
      // BUG-P08-07: Em closes/MCUs vocais (`singer_with_band`) onde apenas o cantor figura em `participants`
      // (sem integrante específico em foco), não injetar o bloco denso de todos os 5 músicos da banda,
      // evitando empurrar os 5 integrantes para dentro de um close 65–85mm do cantor.
      const shouldLockMusiciansInPrompt =
        resolvedSceneCategory === 'band_full' ||
        resolvedSceneCategory === 'musician_solo' ||
        matchedMembers.length > 0 ||
        participantTokens.some((tok) => /\b(banda|band|ensemble|m[uú]sicos?)\b/i.test(tok))
      if (shouldLockMusiciansInPrompt) {
        const membersToLock = matchedMembers.length > 0 ? matchedMembers : allMembers
        identityLockedPrompt = applyMusicianIdentityLock(identityLockedPrompt, {
          members: membersToLock.map((m) => ({
            name: m.name,
            musicalRole: m.musicalRole,
            officialInstrument: m.officialInstrument || m.instrument,
            physicalCharacteristics: m.physicalCharacteristics,
          })),
          bandLabel: `${selectedArtistProfile?.stageName || 'Artist'} band`,
        })
      }
    }
    const runArtisticContext = buildRunPhotorealismContextForScene(input.runId)
    const photorealisticPrompt = applyGlobalImageRealismPolicy({
      prompt: identityLockedPrompt,
      artisticContext: runArtisticContext,
    }).prompt
    const stagePlacementMode = resolveStagePlacementMode({
      ...placementContext,
      prompt: photorealisticPrompt,
      narrative: resolvedSceneCategory === 'broll',
    })
    const promptBinding = bindFlowScenePromptWithLoadedAliases({
      rawPrompt: applyStagePlacementPolicy(photorealisticPrompt, stagePlacementMode),
      loadedIngredients: preparedIngredients,
      sceneCategory: resolvedSceneCategory,
      artistProfile: selectedArtistProfile,
    })
    sharedFlowStageTimings.record({
      runId: input.runId,
      targetKind: 'frame',
      targetId: input.sceneId,
      promptPrepMs: Date.now() - promptPrepStartMs,
    })

    if (
      preparedIngredients.length > 0 &&
      (!promptBinding.allLoadedAliasesReferenced || !promptBinding.everyPromptAliasBackedByLoadedIngredient)
    ) {
      return {
        allowed: false,
        status: 'conflict',
        errorCode: 'PROMPT_ALIAS_MISMATCH_BLOCKED',
        message: `Inconsistência entre aliases do prompt e ingredientes carregados para a cena ${input.sceneId}. Geração bloqueada preventivamente.`,
        data: { promptBinding },
      }
    }

    const warnings = [...sceneBindingCheck.warnings, ...sceneIngredientSelection.warnings]
    if (promptBinding.orphanAliasesRemoved.length > 0) {
      warnings.push(
        `ORPHAN_PROMPT_ALIASES_SANITIZED: Removidos aliases sem ingrediente anexado (${promptBinding.orphanAliasesRemoved.join(', ')}).`,
      )
    }

    return {
      allowed: true,
      project,
      graphRecord,
      graphSynced: syncedRoots.changed,
      selectedArtistProfile,
      linkedRefIdsInDb: mergedRefIds,
      boundRefs,
      resolvedSceneCategory,
      mandatoryAudit,
      selectedIngredients: preparedIngredients,
      deferredByLimit: sceneIngredientSelection.deferredByLimit,
      officialIdentityPreserved: sceneIngredientSelection.officialIdentityPreserved,
      warnings,
      promptBinding,
      sceneMeta: {
        storyboardCategory,
        participants,
        instruments,
        framing: String(sceneAttrs.framing ?? '').trim(),
        cameraAngle: String(sceneAttrs.cameraAngle ?? '').trim(),
        spatialPosition: String(sceneAttrs.spatialPosition ?? '').trim(),
        sceneQcCriteria: asStringList(sceneAttrs.qcCriteria),
      },
    }
  }

  /**
   * Etapa 1 não-bloqueante de geração de frame: prepara plano, valida ingredientes oficiais,
   * adquire lease curto apenas para preflight/submissão no FlowPilot, libera o lease imediatamente
   * após obter `providerJobId` e retorna o contexto para monitoramento remoto e download independente.
   */
  async submitSceneInitialFrameAsync(
    input: GenerateSceneInitialFrameInput,
  ): Promise<
    | { ok: true; context: SubmittedSceneFrameJobContext }
    | { ok: false; envelope: ToolResultEnvelope }
  > {
    const hasPersistedRun = Boolean(input.approval || aiStudioRepository.getRun(input.runId))
    const ledgerAnchor = hasPersistedRun
      ? input.approval ??
        aiStudioRepository.ensureRunExecutionLedgerAnchor({
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          runId: input.runId,
        })
      : null

    const plan = this.prepareSceneFrameDispatchPlan({
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
      runId: input.runId,
      sceneNumber: input.sceneNumber,
      sceneId: input.sceneId,
      prompt: input.prompt,
      pertinentRefIds: input.pertinentRefIds,
      sceneCategory: input.sceneCategory,
      participants: input.participants,
      instruments: input.instruments,
      includeCharacterSheet: input.includeCharacterSheet,
      allowPilotQcDelegation: Boolean(
        input.allowPilotQcDelegation && ledgerAnchor?.allowPilotQcDelegation,
      ),
      approvalId: ledgerAnchor?.id ?? `standalone_editor_${input.runId}`,
      isolatedWorkspaceVerified: input.isolatedWorkspaceVerified,
      requireArtistRegistryProfile: input.requireArtistRegistryProfile,
      allowStandaloneWithoutGraph: input.allowStandaloneWithoutGraph,
    })

    if (!plan.allowed) {
      return {
        ok: false,
        envelope: {
          status: plan.status,
          requestId: input.requestId,
          error: {
            code: plan.errorCode,
            message: plan.message,
          },
          ...(plan.data ? { data: plan.data } : {}),
        },
      }
    }

    const {
      project,
      graphRecord,
      selectedArtistProfile,
      boundRefs,
      resolvedSceneCategory,
      mandatoryAudit,
      selectedIngredients,
      warnings,
      sceneMeta,
    } = plan

    if (selectedIngredients.length > 0 && input.uploadRightsConsented === false) {
      return {
        ok: false,
        envelope: {
          status: 'needs_approval',
          requestId: input.requestId,
          error: {
            code: 'UPLOAD_RIGHTS_CONSENT_REQUIRED',
            message: `A cena "${input.sceneId}" exige upload de ${selectedIngredients.length} ingrediente(s) visual(is) e requer consentimento explícito de direitos de upload.`,
          },
        },
      }
    }

    if (plan.graphSynced) {
      await withSerializedDbMutation(() => {
        const freshRec = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)
        if (!freshRec) return
        const freshSync = syncPermanentIdentityRootsInGraph(freshRec.graph, selectedArtistProfile)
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
      })
    }

    const selectedArtistOfficialKeys = selectedArtistProfile
      ? collectAllArtistImagePathKeys(selectedArtistProfile)
      : new Set<string>()

    const jobManager = this.deps.asyncJobManager ?? defaultAiStudioAsyncJobManager
    const asyncJob = await jobManager.createOrResumeJob({
      requestId: input.requestId,
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
      runId: input.runId,
      toolName: 'flow_generate_image',
      targetRefId: input.sceneId,
      sceneNumber: input.sceneNumber,
      initialStageLabel: `Preparando frame ${input.sceneId}`,
    })

    const provider = this.getProvider()
    let lease: ReturnType<typeof acquireFlowSessionLease> | null = null
    try {
      lease = acquireFlowSessionLease('video_queue', 60_000)
    } catch (leaseErr) {
      const msg = leaseErr instanceof Error ? leaseErr.message : 'Sessão Chrome ocupada.'
      await jobManager.failJob({ jobId: asyncJob.jobId, errorCode: 'FLOW_SESSION_BUSY', errorMessage: msg })
      return {
        ok: false,
        envelope: {
          status: 'retryable_error',
          requestId: input.requestId,
          jobId: asyncJob.jobId,
          error: { code: 'FLOW_SESSION_BUSY', message: msg },
        },
      }
    }

    let submittedSuccessfully = false
    try {
      await jobManager.recordCheckpoint({
        jobId: asyncJob.jobId,
        status: 'running',
        progressPercent: 12,
        stageLabel: 'Preflight FlowPilot selector-v6',
        checkpoint: 'preflight_flowpilot',
      })

      const preflightScope = this.getPreflightScope(provider)
      const runRec = aiStudioRepository.getRun(input.runId)
      const requestedModel =
        input.imageModel?.trim() ||
        runRec?.productionConfig?.sceneImageModel?.trim() ||
        runRec?.imageModel?.trim() ||
        DEFAULT_AI_STUDIO_IMAGE_MODEL
      const expectedFreeOnly =
        input.expectedFreeOnly === true ||
        runRec?.productionConfig?.flowModality === 'free_only' ||
        input.maxCreditsPerJob === 0
      const preflightModelKey = `image:${requestedModel}`

      // 1º passo leve: /health + compatibilidade estrutural (pula /selftest se preflight já estiver em cache válido!)
      const activeRevision = getDefaultFlowCompatStore().getActiveRevision()
      const precheckHealthCompat = await this.ensureCompatibleFlowPilot(
        provider,
        false,
        { allowBusyRemoteJob: input.allowBusyRemoteJob, skipSelftest: true },
      )
      if (!precheckHealthCompat.ok) {
        const isRetryableCompat =
          precheckHealthCompat.code === 'FLOW_SESSION_BUSY' ||
          precheckHealthCompat.code === 'FLOW_SELFTEST_TRANSIENT_ERROR'
        await jobManager.failJob({
          jobId: asyncJob.jobId,
          errorCode: precheckHealthCompat.code,
          errorMessage: precheckHealthCompat.message,
        })
        return {
          ok: false,
          envelope: {
            status: isRetryableCompat ? 'retryable_error' : 'fatal_error',
            requestId: input.requestId,
            jobId: asyncJob.jobId,
            error: { code: precheckHealthCompat.code, message: precheckHealthCompat.message },
          },
        }
      }

      const buildSceneImgPreflightKeyInput = () => ({
        scope: preflightScope,
        namespace: 'scene_image',
        flowPilotVersion: precheckHealthCompat.version,
        compatRevision: activeRevision,
        accountId: getObservedFlowAccountId(preflightScope),
        modelId: preflightModelKey,
        expectedFreeOnly,
      })

      const isValidSceneImgPreflight = (
        p: SceneImagePreflightPayload | null | undefined,
      ): p is SceneImagePreflightPayload =>
        Boolean(p && typeof p.matchedModelId === 'string' && p.matchedModelId.trim().length > 0)

      const cachedSceneImgPreflight = getValidFlowPreflight<SceneImagePreflightPayload>(
        buildSceneImgPreflightKeyInput(),
      )?.payload
      let scenePreflight: SceneImagePreflightPayload | null = isValidSceneImgPreflight(
        cachedSceneImgPreflight,
      )
        ? cachedSceneImgPreflight
        : null
      let scenePreflightCacheHit = scenePreflight !== null

      if (!scenePreflight) {
        type SceneImgPreflightOutcome =
          | { ok: true; payload: SceneImagePreflightPayload; cacheHit: boolean }
          | { ok: false; envelope: ToolResultEnvelope }

        const outcome: SceneImgPreflightOutcome = await withFlowPilotPreflightLock(async () => {
          const rechecked = getValidFlowPreflight<SceneImagePreflightPayload>(buildSceneImgPreflightKeyInput())
          if (rechecked && isValidSceneImgPreflight(rechecked.payload)) {
            return { ok: true as const, payload: rechecked.payload, cacheHit: true }
          }

          const dedupeKey = buildFlowPreflightCacheKey(buildSceneImgPreflightKeyInput())
          return runDedupedFlowPreflight<SceneImgPreflightOutcome>(dedupeKey, async () => {
            const shouldVerifyDom = input.verifyDomSelectors ?? this.deps.verifyDomSelectorsOnStart ?? true
            const compatRes = shouldVerifyDom
              ? await this.ensureCompatibleFlowPilot(provider, true, {
                  allowBusyRemoteJob: input.allowBusyRemoteJob,
                })
              : precheckHealthCompat
            if (!compatRes.ok) {
              const isRetryableCompat =
                compatRes.code === 'FLOW_SESSION_BUSY' ||
                compatRes.code === 'FLOW_SELFTEST_TRANSIENT_ERROR'
              return {
                ok: false as const,
                envelope: {
                  status: isRetryableCompat ? 'retryable_error' : 'fatal_error',
                  requestId: input.requestId,
                  jobId: asyncJob.jobId,
                  error: { code: compatRes.code, message: compatRes.message },
                },
              }
            }

            let caps: FlowProviderCapabilities
            try {
              const capFn = provider.capabilities.bind(provider) as (opts: {
                forceRefresh?: boolean
                probeMode?: 'quick' | 'full'
                skipProjects?: boolean
                skipDoctor?: boolean
                knownHealth?: { ok: boolean; version: string | null } | null
              }) => Promise<FlowProviderCapabilities>
              caps = await capFn({
                forceRefresh: true,
                probeMode: 'quick',
                skipProjects: true,
                knownHealth: compatRes.health,
              })
              if (
                !caps.busyWithRunningJob &&
                (caps.image.discoveredModels?.length ?? 0) === 0 &&
                (caps.image.models?.length ?? 0) === 0
              ) {
                caps = await capFn({
                  forceRefresh: true,
                  probeMode: 'full',
                  skipProjects: true,
                  knownHealth: compatRes.health,
                })
              }
            } catch (capsErr) {
              if (isFlowSessionBusyError(capsErr)) {
                return {
                  ok: false as const,
                  envelope: {
                    status: 'retryable_error',
                    requestId: input.requestId,
                    jobId: asyncJob.jobId,
                    error: {
                      code: 'FLOW_SESSION_BUSY',
                      message:
                        capsErr instanceof Error
                          ? capsErr.message
                          : 'Sessão do Google Flow ocupada consultando modelos.',
                    },
                  },
                }
              }
              throw capsErr
            }

            let doctorRes: Awaited<ReturnType<FlowPilotHttpProvider['runDoctor']>> | null = null
            if (!caps.authenticated && !caps.busyWithRunningJob && typeof provider.runDoctor === 'function') {
              try {
                doctorRes = await provider.runDoctor()
              } catch (docErr) {
                if (isFlowSessionBusyError(docErr)) {
                  return {
                    ok: false as const,
                    envelope: {
                      status: 'retryable_error',
                      requestId: input.requestId,
                      jobId: asyncJob.jobId,
                      error: {
                        code: 'FLOW_SESSION_BUSY',
                        message:
                          docErr instanceof Error
                            ? docErr.message
                            : 'Sessão do Google Flow ocupada executando outro job.',
                      },
                    },
                  }
                }
                throw docErr
              }
              if (!doctorRes.connected || !doctorRes.signedIn) {
                const authMsg =
                  doctorRes.message ||
                  'Sessão do Google Flow não autenticada no perfil dedicado do FlowPilot.'
                invalidateFlowPreflightForError('FLOW_SESSION_NOT_AUTHENTICATED', 'signed_out', authMsg)
                return {
                  ok: false as const,
                  envelope: {
                    status: 'auth_expired',
                    requestId: input.requestId,
                    jobId: asyncJob.jobId,
                    error: { code: 'FLOW_SESSION_NOT_AUTHENTICATED', message: authMsg },
                    data: { doctor: doctorRes },
                  },
                }
              }
            }

            if (caps.busyWithRunningJob && (caps.image.discoveredModels?.length ?? 0) === 0) {
              return {
                ok: false as const,
                envelope: {
                  status: 'retryable_error',
                  requestId: input.requestId,
                  jobId: asyncJob.jobId,
                  error: {
                    code: 'FLOW_SESSION_BUSY',
                    message:
                      'Sessão do Google Flow ocupada executando outro job (/models retornou job_running).',
                  },
                },
              }
            }

            const discoveredImageModels =
              caps.image.discoveredModels && caps.image.discoveredModels.length > 0
                ? caps.image.discoveredModels
                : caps.image.models ?? []

            const strictModel = resolveStrictRequestedImageModel(requestedModel, discoveredImageModels, {
              requireConfirmedCost: false,
              expectedFreeOnly,
            })

            if (!strictModel.ok) {
              invalidateFlowPreflightForError(strictModel.code, null, strictModel.message)
              return {
                ok: false as const,
                envelope: {
                  status: 'fatal_error',
                  requestId: input.requestId,
                  jobId: asyncJob.jobId,
                  error: { code: strictModel.code, message: strictModel.message },
                  data: {
                    requestedModel: strictModel.requestedModel,
                    availableImageModels: strictModel.availableModels,
                    quotedCredits: strictModel.quotedCredits ?? null,
                    noAutomaticFallbackApplied: true,
                  },
                },
              }
            }

            const matchedModel = strictModel.model
            const quotedCredits = quoteModelCredits(matchedModel.credits)

            const freshCachedBalance = caps.credits?.flowBalance?.credits ?? null
            const liveCreditsRes =
              freshCachedBalance != null
                ? caps.credits
                : typeof provider.getCredits === 'function'
                  ? await provider.getCredits(true).catch(() => caps.credits)
                  : caps.credits
            const creditsBeforeVal = liveCreditsRes?.flowBalance?.credits ?? freshCachedBalance

            const detectedAccountId =
              extractFlowAccountIdentity(doctorRes, liveCreditsRes, caps) ??
              getObservedFlowAccountId(preflightScope)
            const resolvedVer = compatRes.version ?? caps.flowPilotVersion ?? null
            observeFlowPilotInstance(preflightScope, {
              version: resolvedVer,
              accountId: detectedAccountId,
            })

            const payload: SceneImagePreflightPayload = {
              matchedModelId: matchedModel.id,
              quotedCredits,
              providerMaxRefs:
                typeof caps.maxReferenceImages === 'number' && caps.maxReferenceImages > 0
                  ? caps.maxReferenceImages
                  : DEFAULT_FLOW_IMAGE_MAX_INGREDIENTS,
              creditsBefore: creditsBeforeVal,
              compatRevision: compatRes.revision,
              accountId: detectedAccountId,
            }
            recordFlowPreflightSuccess(
              {
                scope: preflightScope,
                namespace: 'scene_image',
                flowPilotVersion: resolvedVer,
                compatRevision: activeRevision,
                accountId: detectedAccountId,
                modelId: preflightModelKey,
                expectedFreeOnly,
              },
              payload,
            )
            return { ok: true as const, payload, cacheHit: false }
          })
        })

        if (!outcome.ok) {
          if (outcome.envelope.error) {
            await jobManager.failJob({
              jobId: asyncJob.jobId,
              errorCode: outcome.envelope.error.code,
              errorMessage: outcome.envelope.error.message,
            })
          }
          return { ok: false, envelope: outcome.envelope }
        }
        scenePreflight = outcome.payload
        scenePreflightCacheHit = outcome.cacheHit
      }

      const compatRes = { revision: scenePreflight.compatRevision }
      const matchedModel = { id: scenePreflight.matchedModelId?.trim() || requestedModel }
      const quotedCredits = scenePreflight.quotedCredits
      const providerMaxRefs =
        typeof scenePreflight.providerMaxRefs === 'number' && scenePreflight.providerMaxRefs > 0
          ? scenePreflight.providerMaxRefs
          : DEFAULT_FLOW_IMAGE_MAX_INGREDIENTS
      const creditsBefore = scenePreflight.creditsBefore
      const observedAccountId = scenePreflight.accountId || getObservedFlowAccountId(preflightScope)

      const projectRootDir = project.projectFolderPath
        ? path.resolve(project.projectFolderPath)
        : path.join(process.cwd(), 'workspace', 'projects', project.id)
      const finalSelectedSceneRefs = selectedIngredients.slice(0, providerMaxRefs)
      const deferredByProviderCap = selectedIngredients.slice(providerMaxRefs)
      const runtimeWarnings = [...warnings]

      if (deferredByProviderCap.length > 0) {
        const selectedIds = new Set(finalSelectedSceneRefs.map((r) => r.refId))
        const droppedMandatoryOfficial = deferredByProviderCap.filter(
          (r) => r.mandatoryOfficialIdentity,
        )
        const droppedRequiredChecks = mandatoryAudit.checks.filter(
          (chk) =>
            chk.required &&
            chk.satisfied &&
            chk.matchedRefIds.length > 0 &&
            !chk.matchedRefIds.some((id) => selectedIds.has(id)),
        )
        if (droppedMandatoryOfficial.length > 0 || droppedRequiredChecks.length > 0) {
          const droppedNames = [
            ...droppedMandatoryOfficial.map((d) => `${d.alias} (${d.fileName})`),
            ...droppedRequiredChecks.map((d) => d.requirement),
          ]
          const capMsg = `Limite de ingredientes do provedor (${providerMaxRefs}) descartaria referência(s) obrigatória(s) da cena ${input.sceneId} (${droppedNames.join('; ')}). Geração bloqueada preventivamente sem consumir créditos.`
          await jobManager.failJob({
            jobId: asyncJob.jobId,
            errorCode: 'MANDATORY_INGREDIENT_DROPPED_BY_PROVIDER_CAP',
            errorMessage: capMsg,
          })
          return {
            ok: false,
            envelope: {
              status: 'conflict',
              requestId: input.requestId,
              jobId: asyncJob.jobId,
              error: {
                code: 'MANDATORY_INGREDIENT_DROPPED_BY_PROVIDER_CAP',
                message: capMsg,
              },
              data: {
                providerMaxRefs,
                droppedMandatoryOfficial: droppedMandatoryOfficial.map((d) => d.refId),
                droppedRequiredChecks,
              },
            },
          }
        }
        runtimeWarnings.push(
          `FLOW_PROVIDER_INGREDIENT_CAP_APPLIED: Limite de ${providerMaxRefs} ingredientes na cena; adiados: ${deferredByProviderCap.map((d) => d.fileName).join(', ')}.`,
        )
      }

      const finalPromptBinding =
        deferredByProviderCap.length > 0
          ? bindFlowScenePromptWithLoadedAliases({
            rawPrompt: plan.promptBinding.boundPrompt,
            loadedIngredients: finalSelectedSceneRefs,
            sceneCategory: resolvedSceneCategory,
            artistProfile: selectedArtistProfile,
          })
          : plan.promptBinding

      if (
        finalSelectedSceneRefs.length > 0 &&
        (!finalPromptBinding.allLoadedAliasesReferenced ||
          !finalPromptBinding.everyPromptAliasBackedByLoadedIngredient)
      ) {
        const bindErr = `Prompt da cena ${input.sceneId} não corresponde 1-para-1 aos ingredientes efetivamente preparados (${finalSelectedSceneRefs.map((r) => r.alias).join(', ')}). Geração bloqueada antes da submissão.`
        await jobManager.failJob({
          jobId: asyncJob.jobId,
          errorCode: 'PROMPT_ALIAS_MISMATCH_BLOCKED',
          errorMessage: bindErr,
        })
        return {
          ok: false,
          envelope: {
            status: 'conflict',
            requestId: input.requestId,
            jobId: asyncJob.jobId,
            error: { code: 'PROMPT_ALIAS_MISMATCH_BLOCKED', message: bindErr },
            data: { finalPromptBinding },
          },
        }
      }

      const boundByRefId = new Map(boundRefs.map((b) => [b.refId, b]))
      const flowRefs: FlowRefSnapshot[] = []
      const sourceOrigins: Array<Record<string, unknown>> = []
      const sentReferencesAudit: SentFlowReferenceAuditEntry[] = []
      const dispatchedTransportFileNames: string[] = []
      const seenTransportSha = new Set<string>()

      for (let idx = 0; idx < finalSelectedSceneRefs.length; idx += 1) {
        const ref = finalSelectedSceneRefs[idx]!
        if (!fs.existsSync(ref.localPath)) {
          const missMsg = `Arquivo do ingrediente "${ref.alias}" (${ref.refId}) desapareceu do disco antes do envio: ${ref.localPath}`
          await jobManager.failJob({
            jobId: asyncJob.jobId,
            errorCode: 'SCENE_INGREDIENT_FILE_MISSING_BEFORE_SUBMIT',
            errorMessage: missMsg,
          })
          return {
            ok: false,
            envelope: {
              status: 'conflict',
              requestId: input.requestId,
              jobId: asyncJob.jobId,
              error: { code: 'SCENE_INGREDIENT_FILE_MISSING_BEFORE_SUBMIT', message: missMsg },
            },
          }
        }
        const liveSha = sha256OfFileCached(ref.localPath).sha256
        if (liveSha !== ref.diskSha256) {
          const hashErr = `Hash SHA-256 do ingrediente "${ref.alias}" (${ref.fileName}) alterou em disco entre validação e envio.`
          await jobManager.failJob({
            jobId: asyncJob.jobId,
            errorCode: 'UPSTREAM_SOURCE_HASH_MISMATCH',
            errorMessage: hashErr,
          })
          return {
            ok: false,
            envelope: {
              status: 'conflict',
              requestId: input.requestId,
              jobId: asyncJob.jobId,
              error: { code: 'UPSTREAM_SOURCE_HASH_MISMATCH', message: hashErr },
            },
          }
        }
        if (seenTransportSha.has(liveSha)) continue
        seenTransportSha.add(liveSha)

        const nodeKind = ref.normalizedNodeKind
        const effectiveFlowProjForCache = input.flowProjectId ?? graphRecord.flowProjectId ?? null
        const sceneTrCfg: ReferenceTransportConfig =
          input.transportConfig ?? { maxLongEdgePx: 2560, ffmpegQscale: 2 }
        const sceneTrSig = sbTransportConfigSignature(sceneTrCfg)
        const uploadCacheKey = buildIngredientUploadCacheKey({
          sha256: liveSha,
          refId: ref.refId,
          version: ref.version,
          flowProjectId: effectiveFlowProjForCache,
          accountId: observedAccountId,
        })
        const cachedTransport = getCachedIngredientTransport<ReferenceTransportAuditRecord>(
          uploadCacheKey,
          sceneTrSig,
        )
        const transport =
          cachedTransport &&
          cachedTransport.originalSha256 === liveSha &&
          fs.existsSync(cachedTransport.dispatchedToProvider.filePath)
            ? cachedTransport
            : await prepareAuditedReferenceTransport({
                sourceRefId: ref.refId,
                sourceNodeKind: nodeKind,
                canonicalPath: ref.localPath,
                expectedCanonicalSha256: liveSha,
                projectRootDir,
                transportConfig: sceneTrCfg,
              })
        setCachedIngredientTransport(uploadCacheKey, transport, sceneTrSig)
        if (!fs.existsSync(transport.dispatchedToProvider.filePath)) {
          const trErr = `Arquivo de transporte CDP não foi gravado para "${ref.alias}" (${ref.refId}).`
          await jobManager.failJob({
            jobId: asyncJob.jobId,
            errorCode: 'SCENE_INGREDIENT_TRANSPORT_MISSING',
            errorMessage: trErr,
          })
          return {
            ok: false,
            envelope: {
              status: 'conflict',
              requestId: input.requestId,
              jobId: asyncJob.jobId,
              error: { code: 'SCENE_INGREDIENT_TRANSPORT_MISSING', message: trErr },
            },
          }
        }

        const normPathKey = path.resolve(ref.localPath).replace(/\//g, '\\').replace(/\\+/g, '\\').toLowerCase()
        const isOfficial =
          ref.origin === 'user_official' ||
          nodeKind === 'permanent_singer_identity' ||
          nodeKind === 'permanent_band_identity' ||
          selectedArtistOfficialKeys.has(normPathKey)
        const boundEntry = boundByRefId.get(ref.refId)
        const flowRefType = inferFlowRefTypeForNode(nodeKind)

        await withSerializedDbMutation(() => {
          const canonicalImg = flowImagesRegistry.registerImage({
            projectId: input.projectId,
            localPath: ref.localPath,
            name: `${ref.refId} (v${ref.version})`,
            tagKey: ref.alias.replace(/^\[|\]$/g, ''),
            type: flowRefType,
            origin: 'flow_tag',
            approvalStatus: 'approved',
            reusable: true,
          })
          flowImagesRegistry.updateImageMeta(canonicalImg.id, { uploadRightsConsented: true })
          if (path.resolve(transport.dispatchedToProvider.filePath) !== path.resolve(ref.localPath)) {
            const cdpImg = flowImagesRegistry.registerImage({
              projectId: input.projectId,
              localPath: transport.dispatchedToProvider.filePath,
              name: `${ref.refId} (v${ref.version} CDP transport)`,
              tagKey: ref.alias.replace(/^\[|\]$/g, ''),
              type: flowRefType,
              origin: 'flow_tag',
              approvalStatus: 'pending',
              reusable: false,
            })
            flowImagesRegistry.updateImageMeta(cdpImg.id, { uploadRightsConsented: true })
          }
        })

        dispatchedTransportFileNames.push(transport.dispatchedToProvider.fileName)
        flowRefs.push({
          id: `ing-${idx + 1}-${ref.refId}`,
          name: ref.alias.replace(/^\[|\]$/g, ''),
          type: flowRefType,
          origin: 'project_folder',
          localPath: transport.dispatchedToProvider.filePath,
          fileHash: transport.dispatchedToProvider.sha256,
          approvalStatus: 'approved',
          reusable: true,
          uploadRightsConsented: true,
        })
        sourceOrigins.push({
          refId: ref.refId,
          alias: ref.alias,
          label: ref.label || graphRecord.graph.nodes[ref.refId]?.label || ref.refId,
          fileName: ref.fileName,
          ingredientType: ref.ingredientType,
          hierarchyPriority: ref.hierarchyPriority,
          mandatoryOfficialIdentity: ref.mandatoryOfficialIdentity,
          selectionReason: ref.selectionReason,
          version: ref.version,
          origin: isOfficial ? 'user_official' : 'project_derived',
          belongsToChannelId: project.channelId ?? null,
          originalPath: ref.localPath,
          originalSha256: liveSha,
          sentFilePath: transport.dispatchedToProvider.filePath,
          sentSha256: transport.dispatchedToProvider.sha256,
          usedCdpDerivative: transport.dispatchedToProvider.usedDerivative,
          uploadCacheKey,
          pilotQcAcceptedOnly: Boolean(boundEntry?.pilotQcAcceptedOnly),
        })
        sentReferencesAudit.push({
          refId: ref.refId,
          alias: ref.alias,
          label: ref.label || graphRecord.graph.nodes[ref.refId]?.label || ref.refId,
          fileName: ref.fileName,
          ingredientType: ref.ingredientType,
          sourceRole: nodeKind,
          origin: isOfficial ? 'user_official' : 'project_derived',
          hierarchyPriority: ref.hierarchyPriority,
          mandatoryOfficialIdentity: ref.mandatoryOfficialIdentity,
          selectionReason: ref.selectionReason,
          belongsToChannelId: project.channelId ?? null,
          originalPath: ref.localPath,
          originalSha256: liveSha,
          dispatchedPath: transport.dispatchedToProvider.filePath,
          dispatchedSha256: transport.dispatchedToProvider.sha256,
          usedCdpDerivative: transport.dispatchedToProvider.usedDerivative,
        })
      }

      if (mandatoryAudit.requiresVisualIdentity && flowRefs.length === 0) {
        const blockMsg = `Bloqueio preventivo: cena "${input.sceneId}" (${resolvedSceneCategory}) exige identidade visual real e não pode ser submetida ao Google Flow somente por texto (0 ingredientes preparados).`
        await jobManager.failJob({
          jobId: asyncJob.jobId,
          errorCode: 'TEXT_ONLY_PERFORMANCE_GENERATION_FORBIDDEN',
          errorMessage: blockMsg,
        })
        return {
          ok: false,
          envelope: {
            status: 'conflict',
            requestId: input.requestId,
            jobId: asyncJob.jobId,
            error: { code: 'TEXT_ONLY_PERFORMANCE_GENERATION_FORBIDDEN', message: blockMsg },
            data: { resolvedSceneCategory, mandatoryAudit },
          },
        }
      }

      if (flowRefs.length !== finalSelectedSceneRefs.length) {
        const misMsg = `Inconsistência antes do envio: ${finalSelectedSceneRefs.length} ingrediente(s) planejado(s), mas apenas ${flowRefs.length} preparado(s) para upload.`
        await jobManager.failJob({
          jobId: asyncJob.jobId,
          errorCode: 'SCENE_INGREDIENTS_PREPARE_MISMATCH',
          errorMessage: misMsg,
        })
        return {
          ok: false,
          envelope: {
            status: 'conflict',
            requestId: input.requestId,
            jobId: asyncJob.jobId,
            error: { code: 'SCENE_INGREDIENTS_PREPARE_MISMATCH', message: misMsg },
          },
        }
      }

      // Saldo global compartilhado é informativo — nunca bloqueia localmente antes do Google Flow validar.
      const boundFlowProjectId = input.flowProjectId ?? graphRecord.flowProjectId ?? undefined
      const desiredFlowProjectTitle =
        input.flowNewProjectTitle?.trim() || graphRecord.flowProjectTitle?.trim() || `Atlas AI Studio — ${project.name}`

      if (ledgerAnchor) {
        const reservation = await reserveCostBeforeDispatch({
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          runId: input.runId,
          approvalId: ledgerAnchor.id,
          requestId: input.requestId,
          toolName: 'flow_generate_image',
          sceneNumber: input.sceneNumber,
          referenceId: input.sceneId,
          generatedImagesCount: 1,
          providerQuotedCredits: quotedCredits ?? 0,
          isMock: false,
          reservedCredits: quotedCredits ?? 0,
          reservedUsd: 0,
          initialStatus: 'reserved',
          metadata: {
            sceneId: input.sceneId,
            sceneCategory: resolvedSceneCategory,
            model: matchedModel.id,
            quotedCreditsKnown: quotedCredits != null,
            flowBalanceBefore: creditsBefore,
            flowProjectId: boundFlowProjectId ?? null,
            flowProjectUrl: buildFlowProjectUrl(boundFlowProjectId ?? null),
            accountId: observedAccountId,
            compatRevision: compatRes.revision,
            ingredientCount: flowRefs.length,
            ingredientAliases: sentReferencesAudit.map((s) => s.alias ?? s.refId),
            ingredientUploadCacheKeys: sourceOrigins.map((o) => ({
              refId: o.refId,
              version: o.version,
              sha256: o.originalSha256,
              flowProjectId: boundFlowProjectId ?? null,
              accountId: observedAccountId,
              uploadCacheKey: o.uploadCacheKey,
            })),
            sentReferencesAudit,
          },
        })
        if (!reservation.ok) {
          await jobManager.failJob({
            jobId: asyncJob.jobId,
            errorCode: reservation.error.code,
            errorMessage: reservation.error.message,
          })
          return {
            ok: false,
            envelope: {
              status: 'retryable_error',
              requestId: input.requestId,
              jobId: asyncJob.jobId,
              error: reservation.error,
            },
          }
        }
      }

      await jobManager.recordCheckpoint({
        jobId: asyncJob.jobId,
        status: 'running',
        progressPercent: 0,
        stageLabel: boundFlowProjectId
          ? `Enviando frame ${input.sceneId} ao Flow (${matchedModel.id} · ${flowRefs.length} ingrediente(s))`
          : `Criando projeto no Flow e enviando frame ${input.sceneId}`,
        checkpoint: boundFlowProjectId ? 'submitting_to_flow' : 'creating_flow_project',
      })

      logger.info('ai_studio.scene_frame.submitting_with_ingredients', {
        projectId: input.projectId,
        runId: input.runId,
        sceneId: input.sceneId,
        sceneNumber: input.sceneNumber,
        sceneCategory: resolvedSceneCategory,
        model: matchedModel.id,
        ingredientCount: flowRefs.length,
        usedAliases: finalPromptBinding.usedAliases,
        ingredients: sentReferencesAudit.map((s) => ({
          refId: s.refId,
          alias: s.alias ?? null,
          fileName: s.fileName,
          ingredientType: s.ingredientType,
          originalSha256: s.originalSha256,
          dispatchedSha256: s.dispatchedSha256,
          usedCdpDerivative: s.usedCdpDerivative,
        })),
      })

      const effectiveMaxCreditsPerJob = expectedFreeOnly
        ? 0
        : typeof input.maxCreditsPerJob === 'number' &&
            Number.isFinite(input.maxCreditsPerJob) &&
            input.maxCreditsPerJob >= 0
          ? input.maxCreditsPerJob
          : quotedCredits === 0
            ? 0
            : undefined

      let submittedJobId = ''
      let resolvedBoundFlowProjectId: string | null = boundFlowProjectId ?? null
      try {
        const submitResult = await provider.submitImage({
          idempotencyKey: input.requestId,
          projectId: input.projectId,
          batchId: input.runId,
          sceneId: input.sceneId,
          sceneNumber: input.sceneNumber,
          prompt: finalPromptBinding.boundPrompt,
          variants: 1,
          references: flowRefs,
          settings: buildFlowSettings({
            imageModel: matchedModel.id,
            aspectRatio: input.aspectRatio ?? '16:9',
            variants: 1,
            maxCreditsPerJob: effectiveMaxCreditsPerJob,
          }),
          flowProjectId: boundFlowProjectId,
          flowNewProjectTitle: boundFlowProjectId ? null : desiredFlowProjectTitle,
          uploadRightsConsented: flowRefs.length > 0,
        })
        submittedJobId = submitResult.externalJobId
        if (!resolvedBoundFlowProjectId && submitResult.resolvedFlowProjectId) {
          resolvedBoundFlowProjectId = submitResult.resolvedFlowProjectId
        }
        if (resolvedBoundFlowProjectId) {
          recordCanonicalFlowProjectBinding({
            runId: input.runId,
            projectId: input.projectId,
            flowProjectId: resolvedBoundFlowProjectId,
            flowProjectTitle: submitResult.resolvedFlowProjectTitle ?? desiredFlowProjectTitle ?? null,
            accountId: observedAccountId,
            jobId: submittedJobId,
            reason: 'scene_frame_job_submitted',
          })
        }
        await jobManager.recordCheckpoint({
          jobId: asyncJob.jobId,
          status: 'awaiting_provider',
          progressPercent: 0,
          stageLabel:
            submitResult.status === 'running'
              ? `Gerando frame ${input.sceneId} no Flow (${submittedJobId})`
              : `Solicitação aceita pelo Flow — aguardando vaga na fila (${submittedJobId})`,
          checkpoint: submitResult.status === 'running' ? 'provider_stage:running' : 'accepted_by_flow',
          providerJobId: submittedJobId,
        })
        await withSerializedDbMutation(
          () => {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: input.requestId,
              status: 'reserved',
              providerJobId: submittedJobId,
              metadataPatch: {
                flowProjectId: resolvedBoundFlowProjectId,
                flowProjectUrl: buildFlowProjectUrl(resolvedBoundFlowProjectId),
                submittedAt: new Date().toISOString(),
                promptFingerprint: finalPromptBinding.boundPrompt.slice(0, 280),
              },
            })
          },
          { flush: 'immediate' },
        )
      } catch (submitErr) {
        const msg = submitErr instanceof Error ? submitErr.message : String(submitErr)
        const rawCode =
          submitErr && typeof submitErr === 'object' && typeof (submitErr as { code?: unknown }).code === 'string'
            ? String((submitErr as { code: string }).code)
            : null
        const isAmbiguousTimeout = Boolean(submittedJobId) || /abort|timed?\s*out|timeout|econnreset|socket hang up|fetch failed|não retornou um id de job/i.test(msg)
        const isRateLimit = /\b429\b|rate\s*limit|too\s*many\s*requests|usage\s+limit\s+reached|quota\s+exceeded/i.test(msg)
        const isInsufficientCredits =
          rawCode?.toLowerCase() === 'insufficient_credits' ||
          rawCode?.toLowerCase() === 'insufficient_balance' ||
          /\bflow_insufficient_credits\b|insufficient\s+credits|not\s+enough\s+credits|out\s+of\s+credits|saldo\s+insuficiente|sem\s+cr[eé]ditos/i.test(msg)
        const isPlanBenefitExhausted =
          rawCode?.toLowerCase() === 'plan_benefit_exhausted' ||
          /\bflow_plan_benefit_exhausted\b|plan\s+benefit\s+exhausted|benefit\s+exhausted|benef[ií]cio\s+do\s+plano\s+esgotado/i.test(msg)
        const isAuthErr = /\b401\b|\b403\b|not\s+authenticated|unauthenticated|sess[aã]o\s+expirada|login\s+required/i.test(msg)
        const isBusy = /\b409\b|job_running|session\s+busy|another\s+job\s+is\s+running/i.test(msg)
        const errCode = isAmbiguousTimeout
          ? 'SUBMIT_TRANSPORT_ERROR'
          : isBusy
            ? 'FLOW_SESSION_BUSY'
            : isRateLimit
              ? 'FLOW_RATE_LIMITED'
              : isAuthErr
                ? 'FLOW_SESSION_NOT_AUTHENTICATED'
                : isInsufficientCredits
                  ? 'FLOW_INSUFFICIENT_CREDITS'
                  : isPlanBenefitExhausted
                    ? 'FLOW_PLAN_BENEFIT_EXHAUSTED'
                    : 'FLOWPILOT_SUBMIT_REJECTED'
        if (isAuthErr || isInsufficientCredits || isPlanBenefitExhausted) {
          invalidateFlowPreflightForError(errCode, rawCode, msg)
        }
        await withSerializedDbMutation(() => {
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: input.requestId,
            status: isAmbiguousTimeout ? 'uncertain_needs_reconciliation' : 'released',
            actualCredits: isAmbiguousTimeout ? null : 0,
            generatedImagesCount: isAmbiguousTimeout ? 1 : 0,
            errorCode: errCode,
            metadataPatch: { submitError: msg },
          })
        })
        await jobManager.failJob({
          jobId: asyncJob.jobId,
          errorCode: errCode,
          errorMessage: msg,
        })
        return {
          ok: false,
          envelope: {
            status: isAmbiguousTimeout || isRateLimit || isBusy ? 'retryable_error' : isAuthErr ? 'auth_expired' : 'fatal_error',
            requestId: input.requestId,
            jobId: asyncJob.jobId,
            error: {
              code: errCode,
              message: msg,
            },
          },
        }
      }

      submittedSuccessfully = true
      return {
        ok: true,
        context: {
          requestId: input.requestId,
          jobId: asyncJob.jobId,
          submittedJobId,
          submittedAt: new Date().toISOString(),
          timeoutMs: resolveFlowImagePollTimeoutMs(this.deps.maxPollTimeoutMs),
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          runId: input.runId,
          sceneNumber: input.sceneNumber,
          sceneId: input.sceneId,
          project,
          projectRootDir,
          graphRecord,
          desiredFlowProjectTitle,
          resolvedBoundFlowProjectId,
          selectedArtistProfile,
          resolvedSceneCategory,
          mandatoryAudit,
          finalSelectedSceneRefs,
          finalPromptBinding,
          flowRefs,
          dispatchedTransportFileNames,
          sourceOrigins,
          sentReferencesAudit,
          officialIdentityPreserved: plan.officialIdentityPreserved,
          runtimeWarnings,
          sceneMeta,
          matchedModelId: matchedModel.id,
          quotedCredits,
          creditsBefore,
          expectedFreeOnly,
          autoApproveOnQcPass: Boolean(input.autoApproveOnQcPass),
        },
      }
    } finally {
      if (!submittedSuccessfully) {
        await provider.ensureSafeAcceptUploadRightsFalse().catch(() => undefined)
      }
      // Libera o lease da sessão imediatamente após submissão (nunca bloqueia durante polling remoto, download ou QC!)
      lease?.release()
      lease = null
    }
  }

  /**
   * Etapa 2 independente (Fila de Download e Validação de Imagens):
   * baixa a imagem concluída sem segurar lease de sessão, valida integridade binária/dimensões,
   * consolida o ledger/auditoria e opcionalmente roda QC inline (modo single-scene) ou entrega
   * o asset como `pending` para a Fila de QC independente (modo multi-fila).
   */
  async completeSceneInitialFrameDownload(
    ctx: SubmittedSceneFrameJobContext,
    finalJob: FlowProviderJobResult,
    opts?: { runInlineQc?: boolean; autoApproveOnQcPass?: boolean },
  ): Promise<ToolResultEnvelope> {
    const provider = this.getProvider()
    const jobManager = this.deps.asyncJobManager ?? defaultAiStudioAsyncJobManager
    const runInlineQc = opts?.runInlineQc !== false

    try {
      if (finalJob.status !== 'completed' || !finalJob.assets || finalJob.assets.length === 0) {
        const errText = finalJob.errorMessage || `Job ${finalJob.status}`
        const rawProvCode = (finalJob.errorCode ?? '').trim().toLowerCase()
        const cls = classifyFlowError({
          providerErrorCode: finalJob.errorCode,
          message: errText,
        })
        const isPipelinedCorrelationFallback =
          /unrecognized_network_response_while_pipelined/i.test(errText)
        const isTimeoutOrUncertain =
          !isPipelinedCorrelationFallback &&
          (finalJob.status !== 'failed' ||
            rawProvCode === 'generation_timeout' ||
            isFlowTimeoutOrPostSubmitUncertainError(finalJob.errorCode, errText) ||
            cls.requiresReconciliation)
        let code = isPipelinedCorrelationFallback
          ? 'FLOW_GENERATION_FAILED'
          : isTimeoutOrUncertain
            ? 'FLOW_POLL_TIMEOUT'
            : 'FLOW_GENERATION_FAILED'
        let envelopeStatus: ToolResultEnvelope['status'] =
          isPipelinedCorrelationFallback || isTimeoutOrUncertain
            ? 'retryable_error'
            : 'fatal_error'
        const isAttachmentFailure =
          rawProvCode === 'references_not_attached' ||
          cls.category === 'upload_failure' ||
          /references_not_attached|anexad|upload.*ingred/i.test(errText)

        if (!isTimeoutOrUncertain) {
          if (rawProvCode === 'rate_limited' || cls.category === 'rate_limit') {
            code = 'FLOW_RATE_LIMITED'
            envelopeStatus = 'retryable_error'
          } else if (
            rawProvCode === 'insufficient_credits' ||
            rawProvCode === 'insufficient_balance' ||
            /insufficient credits|not enough credits|out of credits|saldo insuficiente|sem cr[eé]ditos/i.test(
              errText,
            )
          ) {
            code = 'FLOW_INSUFFICIENT_CREDITS'
            envelopeStatus = 'fatal_error'
            invalidateFlowPreflightForError(code, finalJob.errorCode, errText)
          } else if (
            rawProvCode === 'plan_benefit_exhausted' ||
            /plan benefit exhausted|benefit exhausted|benef[ií]cio do plano esgotado/i.test(errText)
          ) {
            code = 'FLOW_PLAN_BENEFIT_EXHAUSTED'
            envelopeStatus = 'fatal_error'
            invalidateFlowPreflightForError(code, finalJob.errorCode, errText)
          } else if (rawProvCode === 'credits_over_job_limit') {
            code = 'CREDITS_OVER_JOB_LIMIT'
            envelopeStatus = 'fatal_error'
            invalidateFlowPreflightCache('error:CREDITS_OVER_JOB_LIMIT')
          } else if (
            (rawProvCode === 'option_not_available' || cls.category === 'model_unavailable') &&
            !isTransientFlowUiControlOptionError(errText)
          ) {
            code = 'FLOW_IMAGE_MODEL_UNAVAILABLE'
            envelopeStatus = 'fatal_error'
            invalidateFlowPreflightForError(code, finalJob.errorCode, errText)
          } else if (isTransientFlowUiControlOptionError(errText)) {
            code = 'FLOW_GENERATION_FAILED'
            envelopeStatus = 'retryable_error'
          } else if (isAttachmentFailure) {
            code = 'FLOW_INGREDIENTS_ATTACHMENT_FAILED'
            envelopeStatus = 'retryable_error'
          } else if (rawProvCode === 'signed_out' || cls.category === 'auth_error') {
            code = 'FLOW_SESSION_NOT_AUTHENTICATED'
            envelopeStatus = 'auth_expired'
            invalidateFlowPreflightForError(code, finalJob.errorCode, errText)
          } else if (
            /^internal\s+error$/i.test(errText.trim()) ||
            cls.category === 'provider_transient' ||
            /internal\s+error/i.test(errText)
          ) {
            envelopeStatus = 'retryable_error'
          } else {
            invalidateFlowPreflightForError(code, finalJob.errorCode, errText)
          }
        }
        const statusNext = isTimeoutOrUncertain ? 'uncertain_needs_reconciliation' : 'released'
        await withSerializedDbMutation(
          () => {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: ctx.requestId,
              status: statusNext,
              actualCredits: statusNext === 'released' ? 0 : null,
              generatedImagesCount: statusNext === 'released' ? 0 : 1,
              errorCode: code,
              metadataPatch: {
                providerErrorCode: finalJob.errorCode ?? null,
                providerErrorMessage: errText,
              },
            })
          },
          { flush: statusNext === 'uncertain_needs_reconciliation' ? 'immediate' : true },
        )
        await jobManager.failJob({
          jobId: ctx.jobId,
          errorCode: code,
          errorMessage: errText,
          providerJobId: ctx.submittedJobId,
        })
        return {
          status: envelopeStatus,
          requestId: ctx.requestId,
          jobId: ctx.jobId,
          error: {
            code,
            message: isAttachmentFailure
              ? `Falha ao anexar/selecionar os ${ctx.flowRefs.length} ingrediente(s) visual(is) no Google Flow antes da submissão: ${errText}`
              : finalJob.errorMessage || `Geração do frame ${ctx.sceneId} não concluída.`,
          },
        }
      }

      // Isolamento entre produções: nunca importa mídia se o job completou em outro projeto Flow!
      const reportedFlowProjectId =
        finalJob.flowProjectId?.trim() || finalJob.resolvedFlowProjectId?.trim() || null
      if (
        ctx.resolvedBoundFlowProjectId &&
        reportedFlowProjectId &&
        reportedFlowProjectId.toLowerCase() !== ctx.resolvedBoundFlowProjectId.toLowerCase()
      ) {
        const mismatchMsg = `Isolamento entre produções violado no frame ${ctx.sceneId}: esperado projeto Flow "${ctx.resolvedBoundFlowProjectId}", mas job "${ctx.submittedJobId}" reportou "${reportedFlowProjectId}". Mídia rejeitada sem importação.`
        logger.error('ai_studio.scene_frame.project_mismatch', {
          runId: ctx.runId,
          projectId: ctx.projectId,
          sceneId: ctx.sceneId,
          requestId: ctx.requestId,
          submittedJobId: ctx.submittedJobId,
          expectedFlowProjectId: ctx.resolvedBoundFlowProjectId,
          reportedFlowProjectId,
        })
        const billed = typeof finalJob.creditsUsed === 'number' && finalJob.creditsUsed > 0 ? finalJob.creditsUsed : 0
        await withSerializedDbMutation(
          () => {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: ctx.requestId,
              status: billed > 0 ? 'committed' : 'released',
              actualCredits: billed,
              generatedImagesCount: 0,
              providerJobId: ctx.submittedJobId,
              errorCode: 'FLOW_PROJECT_MISMATCH',
              metadataPatch: {
                expectedFlowProjectId: ctx.resolvedBoundFlowProjectId,
                reportedFlowProjectId,
              },
            })
          },
          { flush: 'immediate' },
        )
        await jobManager.failJob({
          jobId: ctx.jobId,
          errorCode: 'FLOW_PROJECT_MISMATCH',
          errorMessage: mismatchMsg,
          providerJobId: ctx.submittedJobId,
        })
        return {
          status: 'fatal_error',
          requestId: ctx.requestId,
          jobId: ctx.jobId,
          error: { code: 'FLOW_PROJECT_MISMATCH', message: mismatchMsg },
          data: {
            expectedFlowProjectId: ctx.resolvedBoundFlowProjectId,
            reportedFlowProjectId,
          },
        }
      }

      await jobManager.recordCheckpoint({
        jobId: ctx.jobId,
        status: 'downloading',
        progressPercent: 78,
        stageLabel: `Baixando e validando frame ${ctx.sceneId}`,
        checkpoint: 'downloading_asset',
        providerJobId: ctx.submittedJobId,
      })

      const existingAssets = aiStudioRepository
        .listSceneAssetsByRun(ctx.runId, ctx.ownerUserId)
        .filter((a) => a.sceneNumber === ctx.sceneNumber && a.assetRole === 'frame_image')
      const nextVersion = existingAssets.reduce((m, a) => Math.max(m, a.version), 0) + 1
      const firstAssetRef = finalJob.assets[0]!
      const initialExt = extFromImageMime(firstAssetRef.mimeType)
      const relPath = path.join('06_Imagens', `${ctx.sceneId}_frame_v${nextVersion}${initialExt}`)
      const absPath = resolveSafeProjectPath(ctx.projectRootDir, relPath)
      const ownJobMediaIds = new Set<string>(
        (finalJob.assets ?? [])
          .map((a) =>
            (typeof a.metadata?.mediaId === 'string' && a.metadata.mediaId.trim()) ||
            (a.id && !a.id.includes(':') ? a.id.trim() : ''),
          )
          .filter(Boolean),
      )

      let downloaded: { filePath: string; mimeType: string; fileSize?: number }
      let remoteMediaId =
        typeof firstAssetRef.metadata?.mediaId === 'string'
          ? firstAssetRef.metadata.mediaId
          : firstAssetRef.id
      let buf: Buffer
      let integrity: ReturnType<typeof validateDownloadedMediaBuffer>

      const downloadStageStartedAt = Date.now()
      const downloadStartedAtIso = new Date(downloadStageStartedAt).toISOString()
      const flowCompletedAtIso = finalJob.finishedAt ?? undefined
      const flowCompletedMs = flowCompletedAtIso ? Date.parse(flowCompletedAtIso) : NaN
      let downloadFinishedAtMs = downloadStageStartedAt
      let savedToAtlasAtMs = downloadStageStartedAt

      try {
        downloaded = await provider.downloadAsset(firstAssetRef, absPath)
        downloadFinishedAtMs = Date.now()

        // Pré-inspeção do arquivo baixado (SHA-256 + dimensões reais) antes de acionar varredura remota de rail:
        // NUNCA dispara `GET /media` quando o arquivo NÃO coincide com um ingrediente enviado e o job só tem 1 mídia!
        const initialBuf = fs.readFileSync(downloaded.filePath)
        const initialSha = sha256Buffer(initialBuf)
        const initialDims = extractBinaryImageDimensions(initialBuf)
        const uploadedIngredientShas = new Set<string>(
          ctx.sentReferencesAudit.flatMap((s) =>
            [s.originalSha256, s.dispatchedSha256].filter((h): h is string => Boolean(h)),
          ),
        )
        const downloadedMatchesUploadedIngredient = uploadedIngredientShas.has(initialSha)
        const looksLikeSmallJpegUploadRace =
          initialExt !== '.png' &&
          (downloadedMatchesUploadedIngredient ||
            (ownJobMediaIds.size > 1 &&
              initialDims.width != null &&
              initialDims.height != null &&
              initialDims.width > 0 &&
              initialDims.height > 0 &&
              Math.max(initialDims.width, initialDims.height) <= 2560 &&
              initialBuf.length <= 3_500_000))

        // Defesa contra corrida de upload no grid: só consulta `/media` se houver colisão comprovada ou múltiplas variantes!
        if (
          looksLikeSmallJpegUploadRace &&
          ctx.flowRefs.length > 0 &&
          ctx.resolvedBoundFlowProjectId &&
          (downloadedMatchesUploadedIngredient || ownJobMediaIds.size > 1) &&
          typeof provider.listProjectMedia === 'function' &&
          typeof provider.downloadExistingMedia === 'function'
        ) {
          const uploadedNames = new Set(
            ctx.dispatchedTransportFileNames.flatMap((fn) => [
              fn.toLowerCase(),
              path.parse(fn).name.toLowerCase(),
            ]),
          )
          const knownGraphIds = new Set(
            Object.values(ctx.graphRecord.graph.nodes).flatMap((n) =>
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
          const cloudItems = await provider
            .listProjectMedia(ctx.resolvedBoundFlowProjectId, 10)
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
              const newMediaId = getItemId(realGenerated)
              const pngRelPath = path.join('06_Imagens', `${ctx.sceneId}_frame_v${nextVersion}.png`)
              const pngAbsPath = resolveSafeProjectPath(ctx.projectRootDir, pngRelPath)
              const redownloaded = await provider.downloadExistingMedia(
                newMediaId,
                ctx.resolvedBoundFlowProjectId,
                pngAbsPath,
                'original',
              )
              if (pngAbsPath !== downloaded.filePath && fs.existsSync(downloaded.filePath)) {
                await fs.promises.unlink(downloaded.filePath).catch(() => undefined)
              }
              downloaded = redownloaded
              remoteMediaId = newMediaId
            }
          }
        }

        buf = fs.readFileSync(downloaded.filePath)
        integrity = validateDownloadedMediaBuffer(buf, downloaded.mimeType, 'image')
        if (!integrity.valid) {
          throw new Error(
            `Falha de integridade na imagem baixada do frame ${ctx.sceneId}: ${integrity.reason ?? 'assinatura inválida'}`,
          )
        }
        savedToAtlasAtMs = Date.now()
      } catch (downloadErr) {
        const dlMsg = downloadErr instanceof Error ? downloadErr.message : String(downloadErr)
        const remoteMediaIdsList = [...ownJobMediaIds]
        await withSerializedDbMutation(
          () => {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: ctx.requestId,
              status: 'uncertain_needs_reconciliation',
              providerJobId: ctx.submittedJobId,
              errorCode: 'FLOW_DOWNLOAD_FAILED',
              metadataPatch: {
                recoverableDownload: true,
                downloadFailedAt: new Date().toISOString(),
                downloadError: dlMsg,
                ...(ctx.resolvedBoundFlowProjectId ? { flowProjectId: ctx.resolvedBoundFlowProjectId } : {}),
                ...(remoteMediaId ? { remoteMediaId } : {}),
                remoteMediaIds: remoteMediaIdsList,
              },
            })
          },
          { flush: 'immediate' },
        )
        await jobManager.failJob({
          jobId: ctx.jobId,
          errorCode: 'FLOW_DOWNLOAD_FAILED',
          errorMessage: dlMsg,
          recoverable: true,
          providerJobId: ctx.submittedJobId,
        })
        return {
          status: 'retryable_error',
          requestId: ctx.requestId,
          jobId: ctx.jobId,
          error: { code: 'FLOW_DOWNLOAD_FAILED', message: dlMsg },
        }
      }

      const dims = extractBinaryImageDimensions(buf)
      const sha256 = sha256Buffer(buf)
      const jobReportedCredits =
        typeof finalJob.creditsUsed === 'number' && Number.isFinite(finalJob.creditsUsed)
          ? finalJob.creditsUsed
          : null
      const confirmedProviderCredits = jobReportedCredits
      const estimatedCatalogCredits =
        confirmedProviderCredits == null && ctx.quotedCredits != null ? ctx.quotedCredits : null
      const creditAttribution: 'confirmed_provider' | 'estimated_catalog' | 'unknown' =
        confirmedProviderCredits != null
          ? 'confirmed_provider'
          : estimatedCatalogCredits != null
            ? 'estimated_catalog'
            : 'unknown'
      const actualCredits = confirmedProviderCredits ?? estimatedCatalogCredits ?? 0
      const actualModelUsed =
        (typeof finalJob.modelUsed === 'string' && finalJob.modelUsed.trim()
          ? finalJob.modelUsed.trim()
          : null) ??
        (typeof firstAssetRef.metadata?.modelUsed === 'string' &&
          firstAssetRef.metadata.modelUsed.trim()
          ? firstAssetRef.metadata.modelUsed.trim()
          : null) ??
        ctx.matchedModelId
      const creditsAfter =
        jobReportedCredits == null
          ? ((await provider.getCredits(false).catch(() => null))?.flowBalance?.credits ?? null)
          : typeof firstAssetRef.metadata?.flowBalanceAfter === 'number'
            ? (firstAssetRef.metadata.flowBalanceAfter as number)
            : null
      const balanceDelta =
        ctx.creditsBefore != null && creditsAfter != null
          ? Math.max(0, ctx.creditsBefore - creditsAfter)
          : null
      const unattributedBalanceDelta =
        balanceDelta != null ? Number(Math.max(0, balanceDelta - actualCredits).toFixed(4)) : 0
      const runRec = aiStudioRepository.getRun(ctx.runId)

      let qcReport: SceneFrameVisualQcReport | null = null
      let qcCorrectedPrompt: string | null = null

      if (runInlineQc) {
        const sceneFrameQcEvaluator = this.getSceneFrameQc()
        if (sceneFrameQcEvaluator) {
          await jobManager.recordCheckpoint({
            jobId: ctx.jobId,
            status: 'running',
            progressPercent: 88,
            stageLabel: `Executando QC visual multimodal do frame ${ctx.sceneId}`,
            checkpoint: 'visual_qc_scene_frame',
            providerJobId: ctx.submittedJobId,
          })
          try {
            const qcOutcome = await sceneFrameQcEvaluator.evaluateSceneFrameImage({
              projectRootDir: ctx.projectRootDir,
              runId: ctx.runId,
              sceneId: ctx.sceneId,
              sceneNumber: ctx.sceneNumber,
              sceneCategory: ctx.resolvedSceneCategory,
              version: nextVersion,
              generatedImagePath: downloaded.filePath,
              generatedSha256: sha256,
              promptUsed: ctx.finalPromptBinding.boundPrompt,
              framing: ctx.sceneMeta.framing,
              cameraAngle: ctx.sceneMeta.cameraAngle,
              spatialPosition: ctx.sceneMeta.spatialPosition,
              participants: ctx.sceneMeta.participants,
              instruments: ctx.sceneMeta.instruments,
              sceneQcCriteria: ctx.sceneMeta.sceneQcCriteria,
              referenceIngredients: ctx.finalSelectedSceneRefs,
              visualBible: aiStudioRepository.getLatestVisualBible(ctx.runId),
              artistProfile: ctx.selectedArtistProfile,
            })
            qcReport = qcOutcome.report
            qcCorrectedPrompt = qcOutcome.correctedPrompt ?? qcOutcome.report.recommendedPromptPatch ?? null
          } catch (qcErr) {
            const qcErrMsg = qcErr instanceof Error ? qcErr.message : String(qcErr)
            qcReport = {
              inspectedAt: new Date().toISOString(),
              sceneId: ctx.sceneId,
              sceneNumber: ctx.sceneNumber,
              sceneCategory: ctx.resolvedSceneCategory,
              inspectedVersion: nextVersion,
              inspectedSha256: sha256,
              decision: 'rejected',
              qcState: 'evaluator_technical_error',
              evaluatorFailure: true,
              overallScore: 0,
              artistDecharacterized: false,
              blocksLtx25: true,
              summary: `Falha técnica do avaliador de QC visual multimodal para ${ctx.sceneId} (imagem preservada para reavaliação): ${qcErrMsg}`,
              rejectionReasons: [
                `Falha técnica do avaliador de QC visual (${qcErrMsg}). Reavalie o mesmo frame sem regenerar.`,
              ],
              checkedCriteria: [],
              recommendedPromptPatch: null,
              inspectedBy: 'antigravity_multimodal_scene_qc',
              comparedReferences: ctx.finalSelectedSceneRefs.map((s) => ({
                refId: s.refId,
                alias: s.alias,
                fileName: s.fileName,
                ingredientType: s.ingredientType,
              })),
            }
          }
        }
      }

      const qcIsEvaluatorError = Boolean(
        qcReport && (qcReport.evaluatorFailure === true || qcReport.qcState === 'evaluator_technical_error'),
      )
      const qcIsInconclusive = Boolean(qcReport && qcReport.qcState === 'inconclusive')
      const qcRejected = Boolean(
        qcReport &&
          !qcIsEvaluatorError &&
          !qcIsInconclusive &&
          (qcReport.decision === 'rejected' || qcReport.artistDecharacterized || qcReport.blocksLtx25),
      )
      const qcApproved = Boolean(qcReport && !qcIsEvaluatorError && !qcIsInconclusive && qcReport.decision === 'approved' && !qcRejected)
      const shouldAutoApprove = Boolean(
        runInlineQc &&
        qcApproved &&
        ((opts?.autoApproveOnQcPass ?? ctx.autoApproveOnQcPass) || runRec?.autonomyLevel === 'autonomous_bounded'),
      )
      // Falha técnica do avaliador ou resultado inconclusivo NUNCA marca a mídia como 'rejected' (preserva em 'pending' para reavaliação)
      const persistedApprovalStatus: 'approved' | 'rejected' | 'pending' = qcRejected
        ? 'rejected'
        : shouldAutoApprove
          ? 'approved'
          : 'pending'

      const persistStartedAtMs = Date.now()
      const savedAsset = await withSerializedDbMutation(() => {
        if (ctx.resolvedBoundFlowProjectId) {
          const freshGraphRec = aiStudioRepository.getVisualDependencyGraph(ctx.runId, ctx.ownerUserId)
          if (freshGraphRec && freshGraphRec.flowProjectId !== ctx.resolvedBoundFlowProjectId) {
            aiStudioRepository.saveVisualDependencyGraph({
              ownerUserId: ctx.ownerUserId,
              projectId: ctx.projectId,
              runId: ctx.runId,
              graph: freshGraphRec.graph,
              flowProjectId: ctx.resolvedBoundFlowProjectId,
              flowProjectTitle: freshGraphRec.flowProjectTitle ?? ctx.desiredFlowProjectTitle,
            })
          }
        }
        aiStudioRepository.updateCostLedgerEntryStatus({
          requestId: ctx.requestId,
          status: 'committed',
          actualCredits,
          actualUsd: 0,
          generatedImagesCount: 1,
          providerJobId: ctx.submittedJobId,
          metadataPatch: {
            model: actualModelUsed,
            modelUsed: actualModelUsed,
            sceneCategory: ctx.resolvedSceneCategory,
            flowProjectId: ctx.resolvedBoundFlowProjectId,
            flowProjectUrl: buildFlowProjectUrl(ctx.resolvedBoundFlowProjectId),
            remoteMediaId: remoteMediaId || null,
            reconciliationState: 'completed',
            flowBalanceBefore: ctx.creditsBefore,
            flowBalanceAfter: creditsAfter,
            balanceDelta,
            unattributedBalanceDelta,
            creditAttribution,
            confirmedProviderCredits,
            estimatedCatalogCredits,
            ...(ctx.editMode ? { editMode: ctx.editMode } : {}),
            ...(ctx.sourceMediaId ? { sourceMediaId: ctx.sourceMediaId } : {}),
            ...(ctx.surgicalInstruction ? { surgicalInstruction: ctx.surgicalInstruction } : {}),
            sha256,
            width: dims.width,
            height: dims.height,
            ingredientCount: ctx.sentReferencesAudit.length,
            usedAliases: ctx.finalPromptBinding.usedAliases,
            sentReferencesAudit: ctx.sentReferencesAudit,
            qcDecision: qcReport?.decision ?? (runInlineQc ? 'skipped' : 'queued_for_qc'),
            artistDecharacterized: qcReport?.artistDecharacterized ?? false,
            blocksLtx25: qcRejected,
            artistChannelId: ctx.project.channelId ?? null,
            artistProfileId: ctx.selectedArtistProfile?.id ?? null,
          },
        })
        aiStudioRepository.saveGenerationReferenceAudit({
          ownerUserId: ctx.ownerUserId,
          projectId: ctx.projectId,
          runId: ctx.runId,
          channelId: ctx.project.channelId ?? null,
          artistProfileId: ctx.selectedArtistProfile?.id ?? null,
          requestId: ctx.requestId,
          targetKind: 'scene_frame',
          targetRefOrSceneId: ctx.sceneId,
          provider: 'google_flow_flowpilot',
          referencesSent: ctx.sentReferencesAudit,
          crossArtistCheckPassed: true,
          officialPriorityEnforced: ctx.officialIdentityPreserved,
          missingMandatoryWarnings: ctx.runtimeWarnings,
        })
        const freshSceneRow = aiStudioRepository
          .listStoryboardScenes(ctx.runId, ctx.ownerUserId)
          .find((s) => s.sceneNumber === ctx.sceneNumber)
        const freshSceneId = String(freshSceneRow?.attributes?.sceneId ?? '').trim()
        const freshPrevSceneId =
          typeof freshSceneRow?.attributes?.previousMisclassifiedSceneId === 'string'
            ? freshSceneRow.attributes.previousMisclassifiedSceneId.trim()
            : ''
        const persistedFrameSceneId =
          freshSceneId && freshPrevSceneId && freshPrevSceneId === ctx.sceneId.trim()
            ? freshSceneId
            : ctx.sceneId
        const assetRow = aiStudioRepository.saveSceneAsset({
          ownerUserId: ctx.ownerUserId,
          projectId: ctx.projectId,
          runId: ctx.runId,
          sceneNumber: ctx.sceneNumber,
          sceneId: persistedFrameSceneId,
          assetRole: 'frame_image',
          version: nextVersion,
          localPath: downloaded.filePath,
          relativePath: toProjectRelativePath(ctx.projectRootDir, downloaded.filePath),
          sha256,
          fileSize: buf.length,
          mimeType: integrity.mimeType,
          width: dims.width,
          height: dims.height,
          provider: 'google_flow_flowpilot',
          modelUsed: actualModelUsed,
          externalJobId: ctx.submittedJobId,
          promptUsed: ctx.finalPromptBinding.boundPrompt,
          creditsUsed: actualCredits,
          usdUsed: 0,
          sourceOrigins: ctx.sourceOrigins,
          qcReport: (qcReport as unknown as Record<string, unknown>) || null,
          approvalStatus: persistedApprovalStatus,
          pilotQcAccepted: qcApproved,
          lockedByHuman: false,
        })
        if (qcRejected && qcReport) {
          aiStudioRepository.recordDecisionEvent({
            ownerUserId: ctx.ownerUserId,
            projectId: ctx.projectId,
            runId: ctx.runId,
            channelId: ctx.project.channelId ?? null,
            targetKind: 'scene',
            targetId: `${ctx.sceneId}_frame_v${nextVersion}`,
            decision: 'rejected',
            reason: qcReport.summary || qcReport.rejectionReasons.join(' | '),
            diff: {
              sceneId: ctx.sceneId,
              sceneNumber: ctx.sceneNumber,
              assetId: assetRow.id,
              artistDecharacterized: qcReport.artistDecharacterized,
              blocksLtx25: true,
              rejectionReasons: qcReport.rejectionReasons,
            },
            actor: 'delegated_ai',
          })
        }
        return assetRow
      })
      const dbPersistedAtMs = Date.now()
      const frameDownloadMs = Math.max(0, downloadFinishedAtMs - downloadStageStartedAt)
      const frameSaveToAtlasMs = Math.max(0, savedToAtlasAtMs - downloadFinishedAtMs)
      const framePersistMs = Math.max(0, dbPersistedAtMs - persistStartedAtMs)
      const frameFlowToAtlasMs = Number.isFinite(flowCompletedMs)
        ? Math.max(0, dbPersistedAtMs - flowCompletedMs)
        : Math.max(0, dbPersistedAtMs - downloadStageStartedAt)
      const providerStagePatch = mapProviderTimingsToStagePatch(finalJob.providerTimings)
      sharedFlowStageTimings.patchLatest(ctx.runId, 'frame', ctx.sceneId, {
        ...providerStagePatch,
        downloadMs: frameDownloadMs,
        saveToAtlasMs: frameSaveToAtlasMs,
        persistMs: framePersistMs,
        flowToAtlasVisibleMs: frameFlowToAtlasMs,
        reconciliationDecision: 'generated_new',
        timestamps: {
          submittedAt: ctx.submittedAt,
          ...(flowCompletedAtIso ? { flowCompletedAt: flowCompletedAtIso } : {}),
          downloadStartedAt: downloadStartedAtIso,
          downloadFinishedAt: new Date(downloadFinishedAtMs).toISOString(),
          savedToAtlasAt: new Date(savedToAtlasAtMs).toISOString(),
          dbPersistedAt: new Date(dbPersistedAtMs).toISOString(),
        },
      })
      logger.info('ai_studio.flow_pipeline.stage_timings', {
        runId: ctx.runId,
        targetKind: 'frame',
        targetId: ctx.sceneId,
        externalJobId: ctx.submittedJobId,
        ...providerStagePatch,
        downloadMs: frameDownloadMs,
        saveToAtlasMs: frameSaveToAtlasMs,
        persistMs: framePersistMs,
        flowToAtlasVisibleMs: frameFlowToAtlasMs,
      })

      writeAtomicJsonArtifact(
        ctx.projectRootDir,
        '10_Controle',
        `frame-${ctx.sceneId}-v${nextVersion}-meta.json`,
        {
          asset: savedAsset,
          modelUsed: actualModelUsed,
          sceneCategory: ctx.resolvedSceneCategory,
          mandatoryAudit: ctx.mandatoryAudit,
          ingredientCount: ctx.sentReferencesAudit.length,
          usedAliases: ctx.finalPromptBinding.usedAliases,
          sentReferencesAudit: ctx.sentReferencesAudit,
          qcReport,
          blocksLtx25: qcRejected,
          flowBalanceBefore: ctx.creditsBefore,
          flowBalanceAfter: creditsAfter,
        },
      )

      if (qcRejected && qcReport) {
        const rejectMsg = `Frame ${ctx.sceneId} v${nextVersion} rejeitado automaticamente pelo QC visual multimodal e bloqueado para vídeo/LipSync: ${qcReport.summary || qcReport.rejectionReasons.join('; ')}`
        await jobManager.failJob({
          jobId: ctx.jobId,
          errorCode: 'SCENE_FRAME_VISUAL_QC_REJECTED',
          errorMessage: rejectMsg,
          providerJobId: ctx.submittedJobId,
        })
        return {
          status: 'conflict',
          requestId: ctx.requestId,
          jobId: ctx.jobId,
          cost: { estimatedCredits: ctx.quotedCredits ?? 0, confirmedCredits: actualCredits, mock: false },
          error: {
            code: 'SCENE_FRAME_VISUAL_QC_REJECTED',
            message: rejectMsg,
          },
          data: {
            asset: savedAsset,
            qcReport,
            qcCorrectedPrompt,
            blocksLtx25: true,
            sentReferencesAudit: ctx.sentReferencesAudit,
            usedAliases: ctx.finalPromptBinding.usedAliases,
            resolvedSceneCategory: ctx.resolvedSceneCategory,
            flowBalanceBefore: ctx.creditsBefore,
            flowBalanceAfter: creditsAfter,
          },
        }
      }

      // Toda imagem aceita gerada no Google Flow recebe upgrade automático para 4K (0 créditos)
      // em segundo plano pelo coordenador global único — frames rejeitados pelo QC não consomem
      // slots de download nem disputam foco com gerações ativas.
      if (remoteMediaId && ctx.resolvedBoundFlowProjectId && savedAsset.id) {
        this.enqueueBackground4kUpgrade({
          ownerUserId: ctx.ownerUserId,
          projectId: ctx.projectId,
          runId: ctx.runId,
          assetId: savedAsset.id,
          sceneId: ctx.sceneId,
          remoteMediaId,
          flowProjectId: ctx.resolvedBoundFlowProjectId,
        })
      }

      await jobManager.completeJob({
        jobId: ctx.jobId,
        providerJobId: ctx.submittedJobId,
        result: {
          assetId: savedAsset.id,
          localPath: savedAsset.localPath,
          sha256,
          width: dims.width,
          height: dims.height,
          actualCredits,
          modelUsed: actualModelUsed,
          ingredientCount: ctx.sentReferencesAudit.length,
          usedAliases: ctx.finalPromptBinding.usedAliases,
          qcDecision: qcReport?.decision ?? (runInlineQc ? 'skipped' : 'queued_for_qc'),
        },
      })

      return {
        status: 'ok',
        requestId: ctx.requestId,
        jobId: ctx.jobId,
        cost: { estimatedCredits: ctx.quotedCredits ?? 0, confirmedCredits: actualCredits, mock: false },
        data: {
          asset: savedAsset,
          qcReport,
          qcCorrectedPrompt,
          blocksLtx25: false,
          sentReferencesAudit: ctx.sentReferencesAudit,
          usedAliases: ctx.finalPromptBinding.usedAliases,
          resolvedSceneCategory: ctx.resolvedSceneCategory,
          flowBalanceBefore: ctx.creditsBefore,
          flowBalanceAfter: creditsAfter,
        },
      }
    } finally {
      await provider.ensureSafeAcceptUploadRightsFalse().catch(() => undefined)
    }
  }

  /**
   * Recupera e baixa um frame inicial cujo job remoto já concluiu no FlowPilot após reinício ou timeout incerto.
   */
  async completeRecoveredSceneFrameDownload(input: {
    ownerUserId: string
    projectId: string
    runId: string
    sceneNumber: number
    sceneId: string
    ledgerEntry: AiStudioCostLedgerEntry
    remoteJob: FlowProviderJobResult
    recoveredRemoteMediaId?: string | null
    flowProjectId?: string | null
    jobId?: string | null
  }): Promise<{ asset: AiStudioSceneAssetRecord; actualCredits: number; remoteMediaId: string | null }> {
    const provider = this.getProvider()
    const project = this.resolveFlowTargetProject(input.projectId)
    const projectRootDir = project?.projectFolderPath
      ? path.resolve(project.projectFolderPath)
      : path.join(process.cwd(), 'workspace', 'projects', input.projectId)

    const existingAssets = aiStudioRepository
      .listSceneAssetsByRun(input.runId, input.ownerUserId)
      .filter((a) => a.sceneNumber === input.sceneNumber && a.assetRole === 'frame_image')
    const nextVersion = existingAssets.reduce((m, a) => Math.max(m, a.version), 0) + 1
    const firstAssetRef = input.remoteJob.assets?.[0] ?? null
    const ledgerMeta = (input.ledgerEntry.metadata ?? {}) as Record<string, unknown>
    const resolvedFlowProjectId =
      input.flowProjectId?.trim() ||
      (typeof ledgerMeta.flowProjectId === 'string' && ledgerMeta.flowProjectId.trim()) ||
      input.remoteJob.flowProjectId?.trim() ||
      null
    const recoveredMediaId =
      input.recoveredRemoteMediaId?.trim() ||
      (typeof firstAssetRef?.metadata?.mediaId === 'string' && firstAssetRef.metadata.mediaId.trim()) ||
      (firstAssetRef?.id && !firstAssetRef.id.includes(':') ? firstAssetRef.id.trim() : null)
    const downloadFromFlowProject = Boolean(
      input.recoveredRemoteMediaId?.trim() &&
      firstAssetRef?.metadata?.recoveredFromGoogleFlowProject === true &&
      typeof provider.downloadExistingMedia === 'function',
    )
    const ext = downloadFromFlowProject ? '.png' : extFromImageMime(firstAssetRef?.mimeType)
    const relPath = path.join('06_Imagens', `${input.sceneId}_frame_v${nextVersion}${ext}`)
    const absPath = resolveSafeProjectPath(projectRootDir, relPath)
    const downloaded = downloadFromFlowProject
      ? await provider.downloadExistingMedia!(
        input.recoveredRemoteMediaId!.trim(),
        resolvedFlowProjectId ?? undefined,
        absPath,
        'original',
      )
      : await provider.downloadAsset(firstAssetRef!, absPath)
    const buf = fs.readFileSync(downloaded.filePath)
    const integrity = validateDownloadedMediaBuffer(buf, downloaded.mimeType, 'image')
    if (!integrity.valid) {
      throw new Error(
        `Falha de integridade no frame recuperado ${input.sceneId}: ${integrity.reason ?? 'assinatura inválida'}`,
      )
    }

    const dims = extractBinaryImageDimensions(buf)
    const sha256 = sha256Buffer(buf)
    const actualCredits =
      typeof input.remoteJob.creditsUsed === 'number'
        ? input.remoteJob.creditsUsed
        : input.ledgerEntry.reservedCredits
    const fallbackModel =
      typeof input.ledgerEntry.metadata?.model === 'string'
        ? input.ledgerEntry.metadata.model
        : DEFAULT_AI_STUDIO_IMAGE_MODEL
    const modelUsed = input.remoteJob.modelUsed?.trim() || fallbackModel
    const sceneRow = aiStudioRepository
      .listStoryboardScenes(input.runId, input.ownerUserId)
      .find((s) => s.sceneNumber === input.sceneNumber)

    const savedAsset = await withSerializedDbMutation(() => {
      aiStudioRepository.updateCostLedgerEntryStatus({
        requestId: input.ledgerEntry.requestId,
        status: 'committed',
        actualCredits,
        actualUsd: 0,
        generatedImagesCount: 1,
        providerJobId: input.remoteJob.externalJobId,
        metadataPatch: {
          recoveredByWatchdogAt: new Date().toISOString(),
          reconciliationState: 'completed',
          ...(resolvedFlowProjectId ? { flowProjectId: resolvedFlowProjectId } : {}),
          ...(recoveredMediaId ? { remoteMediaId: recoveredMediaId } : {}),
          recoveredFromGoogleFlowProject: downloadFromFlowProject,
          sha256,
          width: dims.width,
          height: dims.height,
        },
      })
      const recoveredSceneId = String(sceneRow?.attributes?.sceneId ?? '').trim()
      const recoveredPrevSceneId =
        typeof sceneRow?.attributes?.previousMisclassifiedSceneId === 'string'
          ? sceneRow.attributes.previousMisclassifiedSceneId.trim()
          : ''
      const persistedRecoveredSceneId =
        recoveredSceneId && recoveredPrevSceneId && recoveredPrevSceneId === input.sceneId.trim()
          ? recoveredSceneId
          : input.sceneId
      return aiStudioRepository.saveSceneAsset({
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        runId: input.runId,
        sceneNumber: input.sceneNumber,
        sceneId: persistedRecoveredSceneId,
        assetRole: 'frame_image',
        version: nextVersion,
        localPath: downloaded.filePath,
        relativePath: toProjectRelativePath(projectRootDir, downloaded.filePath),
        sha256,
        fileSize: buf.length,
        mimeType: integrity.mimeType,
        width: dims.width,
        height: dims.height,
        provider: 'google_flow_flowpilot',
        modelUsed,
        externalJobId: input.remoteJob.externalJobId,
        promptUsed: sceneRow?.flowPrompt || '',
        creditsUsed: actualCredits,
        usdUsed: 0,
        sourceOrigins: recoveredMediaId
          ? [
            {
              role: 'google_flow_recovered_media',
              remoteMediaId: recoveredMediaId,
              flowProjectId: resolvedFlowProjectId,
              providerJobId: input.remoteJob.externalJobId,
            },
          ]
          : [],
        qcReport: null,
        approvalStatus: 'pending',
        pilotQcAccepted: false,
        lockedByHuman: false,
      })
    })

    if (input.jobId) {
      await (this.deps.asyncJobManager ?? defaultAiStudioAsyncJobManager)
        .completeJob({
          jobId: input.jobId,
          providerJobId: input.remoteJob.externalJobId,
          result: {
            assetId: savedAsset.id,
            localPath: savedAsset.localPath,
            sha256,
            actualCredits,
            remoteMediaId: recoveredMediaId,
            flowProjectId: resolvedFlowProjectId,
            recoveredByWatchdog: true,
            recoveredFromGoogleFlowProject: downloadFromFlowProject,
          },
        })
        .catch(() => undefined)
    }

    return { asset: savedAsset, actualCredits, remoteMediaId: recoveredMediaId }
  }

  async generateSceneInitialFrame(
    input: GenerateSceneInitialFrameInput,
  ): Promise<ToolResultEnvelope> {
    const submitted = await this.submitSceneInitialFrameAsync(input)
    if (!submitted.ok) {
      return submitted.envelope
    }
    const ctx = submitted.context
    const provider = this.getProvider()
    const pollMs = this.deps.pollIntervalMs ?? 1_000
    // O prazo só corre enquanto o job está de fato executando: enquanto aguarda na fila serial do FlowPilot
    // (atrás de jobs de outra produção/perfil), o prazo é renovado, limitado por um teto absoluto.
    const hardDeadline = Number.isFinite(FLOWPILOT_QUEUED_HARD_CAP_MS)
      ? Date.now() + FLOWPILOT_QUEUED_HARD_CAP_MS
      : Number.POSITIVE_INFINITY
    let deadline =
      ctx.timeoutMs > 0 && Number.isFinite(ctx.timeoutMs)
        ? Date.now() + ctx.timeoutMs
        : Number.POSITIVE_INFINITY
    let finalJob: FlowProviderJobResult = { externalJobId: ctx.submittedJobId, status: 'queued' }
    let consecutivePollErrors = 0
    const maxConsecutivePollErrors = 8
    const pollRetryBaseMs = Math.min(1_000, Math.max(10, pollMs))
    const pollRetryMaxMs = pollMs <= 50 ? 200 : 15_000

    while (Date.now() < Math.min(deadline, hardDeadline)) {
      try {
        finalJob = await provider.getJob(ctx.submittedJobId)
        consecutivePollErrors = 0
      } catch (pollErr) {
        const msg = pollErr instanceof Error ? pollErr.message : String(pollErr ?? '')
        const status = pollErr instanceof FlowPilotHttpError ? pollErr.status : null
        if (status === 404 || status === 401 || status === 403) {
          throw pollErr
        }
        consecutivePollErrors += 1
        logger.warn('ai_studio.flow_scene_frame.transient_poll_error', {
          runId: ctx.runId,
          sceneId: ctx.sceneId,
          externalJobId: ctx.submittedJobId,
          consecutivePollErrors,
          error: msg,
        })
        if (consecutivePollErrors >= maxConsecutivePollErrors) {
          throw pollErr
        }
        const waitMs = Math.min(pollRetryMaxMs, Math.round(pollRetryBaseMs * Math.pow(1.8, consecutivePollErrors - 1)))
        await new Promise((r) => setTimeout(r, waitMs))
        continue
      }
      if (
        finalJob.status === 'completed' ||
        finalJob.status === 'failed' ||
        finalJob.status === 'cancelled'
      ) {
        break
      }
      if (finalJob.status === 'queued' && Number.isFinite(deadline)) {
        deadline = Math.max(deadline, Date.now() + ctx.timeoutMs)
      }
      const isFlowDownloading =
        finalJob.providerRawStatus === 'downloading' ||
        finalJob.stageLabel === 'Baixando mídia do Flow'
      await new Promise((r) => setTimeout(r, isFlowDownloading ? Math.min(pollMs, 500) : pollMs))
    }
    const result = await this.completeSceneInitialFrameDownload(ctx, finalJob, {
      runInlineQc: true,
      autoApproveOnQcPass: input.autoApproveOnQcPass,
    })
    return {
      ...result,
      data: {
        ...(result.data as Record<string, unknown> | undefined),
        providerJobId: ctx.submittedJobId,
        flowProjectId: ctx.resolvedBoundFlowProjectId ?? finalJob.flowProjectId ?? finalJob.resolvedFlowProjectId ?? null,
      },
    }
  }

  /**
   * Resolve a origem remota no Google Flow (`remoteMediaId` + `flowProjectId`) de um frame já
   * existente no Atlas, consultando (em ordem): asset específico/mais recente, cost ledger e grafo visual.
   */
  resolveSceneFrameFlowOrigin(input: {
    ownerUserId: string
    runId: string
    sceneNumber: number
    assetId?: string | null
  }): {
    asset: AiStudioSceneAssetRecord | null
    remoteMediaId: string | null
    flowProjectId: string | null
  } {
    const assets = aiStudioRepository
      .listSceneAssetsByRun(input.runId, input.ownerUserId)
      .filter((a) => a.assetRole === 'frame_image' && a.sceneNumber === input.sceneNumber)
      .sort((a, b) => b.version - a.version || b.createdAt.localeCompare(a.createdAt))
    const targetAsset = input.assetId
      ? assets.find((a) => a.id === input.assetId) ?? assets[0] ?? null
      : assets[0] ?? null
    const graphRec = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)
    const ledger = aiStudioRepository
      .listCostLedgerByRun(input.runId)
      .filter((e) => e.sceneNumber === input.sceneNumber && e.toolName === 'flow_generate_image')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))

    let remoteMediaId: string | null = null
    let flowProjectId: string | null = graphRec?.flowProjectId?.trim() || null

    const extractFromLedger = (entry: AiStudioCostLedgerEntry | undefined | null) => {
      if (!entry) return
      const meta = (entry.metadata ?? {}) as Record<string, unknown>
      if (!remoteMediaId && typeof meta.remoteMediaId === 'string' && meta.remoteMediaId.trim()) {
        remoteMediaId = meta.remoteMediaId.trim()
      }
      if (!remoteMediaId && Array.isArray(meta.remoteMediaIds)) {
        const first = meta.remoteMediaIds.find((x) => typeof x === 'string' && x.trim())
        if (typeof first === 'string') remoteMediaId = first.trim()
      }
      if (!flowProjectId && typeof meta.flowProjectId === 'string' && meta.flowProjectId.trim()) {
        flowProjectId = meta.flowProjectId.trim()
      }
    }

    if (targetAsset) {
      const qc = (targetAsset.qcReport ?? {}) as Record<string, unknown>
      if (typeof qc.remoteMediaId === 'string' && qc.remoteMediaId.trim()) {
        remoteMediaId = qc.remoteMediaId.trim()
      }
      if (!remoteMediaId && Array.isArray(targetAsset.sourceOrigins)) {
        for (const orig of targetAsset.sourceOrigins) {
          const rid =
            orig && typeof orig === 'object' && typeof (orig as Record<string, unknown>).remoteMediaId === 'string'
              ? String((orig as Record<string, unknown>).remoteMediaId).trim()
              : ''
          if (rid) {
            remoteMediaId = rid
            break
          }
        }
      }
      if (targetAsset.externalJobId) {
        const matchedLedger = ledger.find((e) => e.providerJobId === targetAsset.externalJobId)
        extractFromLedger(matchedLedger)
      }
    }

    if (!remoteMediaId || !flowProjectId) {
      for (const entry of ledger) {
        extractFromLedger(entry)
        if (remoteMediaId && flowProjectId) break
      }
    }

    return { asset: targetAsset, remoteMediaId, flowProjectId }
  }

  /**
   * Etapa 1 não-bloqueante de edição cirúrgica in-place no Google Flow (`POST /media/edit`).
   * Corrige defeitos pontuais diretamente sobre `sourceMediaId` (0 créditos, Nano Banana 2.1),
   * preservando enquadramento, iluminação, cenário e áreas já corretas.
   *
   * Retorna `{ ok: false, fallbackToFullRegenerate: true }` sempre que o provedor não suportar
   * edição ou o frame não tiver `remoteMediaId`/`flowProjectId`, permitindo fallback transparente.
   */
  async submitSceneFrameSurgicalEditAsync(
    input: SubmitSceneFrameSurgicalEditInput,
  ): Promise<
    | { ok: true; context: SubmittedSceneFrameJobContext }
    | { ok: false; fallbackToFullRegenerate: boolean; reason: string; envelope: ToolResultEnvelope }
  > {
    const cleanInstruction = input.instruction?.trim() || ''
    if (cleanInstruction.length < 4) {
      return {
        ok: false,
        fallbackToFullRegenerate: true,
        reason: 'empty_instruction',
        envelope: {
          status: 'fatal_error',
          requestId: input.requestId,
          error: {
            code: 'INVALID_SURGICAL_EDIT_INSTRUCTION',
            message: 'Informe o que deseja corrigir na imagem antes de enviar a edição cirúrgica.',
          },
        },
      }
    }

    const provider = this.getProvider()
    if (typeof provider.submitImageEdit !== 'function') {
      return {
        ok: false,
        fallbackToFullRegenerate: true,
        reason: 'provider_edit_unsupported',
        envelope: {
          status: 'fatal_error',
          requestId: input.requestId,
          error: {
            code: 'FLOW_IMAGE_EDIT_UNSUPPORTED',
            message: 'Provedor Google Flow atual não expõe edição cirúrgica in-place.',
          },
        },
      }
    }

    const origin = this.resolveSceneFrameFlowOrigin({
      ownerUserId: input.ownerUserId,
      runId: input.runId,
      sceneNumber: input.sceneNumber,
      assetId: input.sourceAssetId,
    })
    const sourceMediaId = input.sourceMediaId?.trim() || origin.remoteMediaId || ''
    const flowProjectId = input.flowProjectId?.trim() || origin.flowProjectId || ''
    if (!sourceMediaId || !flowProjectId) {
      return {
        ok: false,
        fallbackToFullRegenerate: true,
        reason: 'missing_source_media_id',
        envelope: {
          status: 'conflict',
          requestId: input.requestId,
          error: {
            code: 'FLOW_SOURCE_MEDIA_ID_MISSING',
            message: `O frame da cena ${input.sceneId} ainda não possui mediaId/projeto do Google Flow registrado para edição cirúrgica.`,
          },
        },
      }
    }

    const hasPersistedRun = Boolean(input.approval || aiStudioRepository.getRun(input.runId))
    const ledgerAnchor = hasPersistedRun
      ? input.approval ??
        aiStudioRepository.ensureRunExecutionLedgerAnchor({
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          runId: input.runId,
        })
      : null

    const storyboardScene = aiStudioRepository
      .listStoryboardScenes(input.runId, input.ownerUserId)
      .find((s) => s.sceneNumber === input.sceneNumber)
    const plan = this.prepareSceneFrameDispatchPlan({
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
      runId: input.runId,
      sceneNumber: input.sceneNumber,
      sceneId: input.sceneId,
      prompt: storyboardScene?.flowPrompt?.trim() || cleanInstruction,
      pertinentRefIds: input.explicitRefIds?.length ? input.explicitRefIds : undefined,
      sceneCategory: input.sceneCategory,
      participants: input.participants,
      instruments: input.instruments,
      allowStandaloneWithoutGraph: true,
    })
    if (!plan.allowed) {
      return {
        ok: false,
        fallbackToFullRegenerate: true,
        reason: `plan_blocked:${plan.errorCode}`,
        envelope: {
          status: plan.status,
          requestId: input.requestId,
          error: { code: plan.errorCode, message: plan.message },
        },
      }
    }

    const {
      project,
      graphRecord,
      selectedArtistProfile,
      resolvedSceneCategory,
      mandatoryAudit,
      selectedIngredients,
      sceneMeta,
    } = plan

    // Seleciona no máximo 0–2 referências cirúrgicas pontuais para não sobrecarregar o editor do Flow
    const explicitSet = new Set((input.explicitRefIds ?? []).map((id) => id.trim()).filter(Boolean))
    const targetKinds = new Set(input.targetRefKinds ?? [])
    let chosenSurgicalRefs: PreparedSceneFrameIngredient[] = []
    if (explicitSet.size > 0) {
      chosenSurgicalRefs = selectedIngredients.filter((ing) => explicitSet.has(ing.refId)).slice(0, 2)
    } else if (targetKinds.size > 0) {
      chosenSurgicalRefs = selectedIngredients
        .filter((ing) => {
          const t = String(ing.ingredientType || '').toLowerCase()
          const nk = String(ing.normalizedNodeKind || '').toLowerCase()
          if (targetKinds.has('singer') && (t.startsWith('singer_') || nk.includes('singer'))) return true
          if (targetKinds.has('wardrobe') && (t.includes('wardrobe') || nk.includes('wardrobe'))) return true
          if (targetKinds.has('microphone') && t.includes('microphone')) return true
          if (targetKinds.has('instrument') && t.includes('instrument')) return true
          if (targetKinds.has('band') && (t.includes('band') || t.includes('musician') || nk.includes('band'))) return true
          return false
        })
        .slice(0, 2)
    }

    const jobManager = this.deps.asyncJobManager ?? defaultAiStudioAsyncJobManager
    const asyncJob = await jobManager.createOrResumeJob({
      requestId: input.requestId,
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
      runId: input.runId,
      toolName: 'flow_generate_image',
      targetRefId: input.sceneId,
      sceneNumber: input.sceneNumber,
      initialStageLabel: `Preparando edição cirúrgica ${input.sceneId}`,
    })

    let lease: ReturnType<typeof acquireFlowSessionLease> | null = null
    try {
      lease = acquireFlowSessionLease('video_queue', 60_000)
    } catch (leaseErr) {
      const msg = leaseErr instanceof Error ? leaseErr.message : 'Sessão Chrome ocupada.'
      await jobManager.failJob({ jobId: asyncJob.jobId, errorCode: 'FLOW_SESSION_BUSY', errorMessage: msg })
      return {
        ok: false,
        fallbackToFullRegenerate: false,
        reason: 'session_busy',
        envelope: {
          status: 'retryable_error',
          requestId: input.requestId,
          jobId: asyncJob.jobId,
          error: { code: 'FLOW_SESSION_BUSY', message: msg },
        },
      }
    }

    let submittedSuccessfully = false
    try {
      const precheckHealthCompat = await this.ensureCompatibleFlowPilot(provider, false, {
        allowBusyRemoteJob: input.allowBusyRemoteJob ?? true,
        skipSelftest: true,
      })
      if (!precheckHealthCompat.ok) {
        const isRetryableCompat =
          precheckHealthCompat.code === 'FLOW_SESSION_BUSY' ||
          precheckHealthCompat.code === 'FLOW_SELFTEST_TRANSIENT_ERROR'
        await jobManager.failJob({
          jobId: asyncJob.jobId,
          errorCode: precheckHealthCompat.code,
          errorMessage: precheckHealthCompat.message,
        })
        return {
          ok: false,
          fallbackToFullRegenerate: !isRetryableCompat,
          reason: `compat:${precheckHealthCompat.code}`,
          envelope: {
            status: isRetryableCompat ? 'retryable_error' : 'fatal_error',
            requestId: input.requestId,
            jobId: asyncJob.jobId,
            error: { code: precheckHealthCompat.code, message: precheckHealthCompat.message },
          },
        }
      }

      if (typeof provider.getHealth === 'function') {
        const liveHealth = await provider.getHealth().catch(() => null)
        if (liveHealth?.atlasConcurrency && liveHealth.atlasConcurrency.supportsImageEdit !== true) {
          const msg = 'Hook atual do FlowPilot ainda não expõe edição cirúrgica (POST /media/edit).'
          await jobManager.failJob({
            jobId: asyncJob.jobId,
            errorCode: 'FLOW_IMAGE_EDIT_UNSUPPORTED',
            errorMessage: msg,
          })
          return {
            ok: false,
            fallbackToFullRegenerate: true,
            reason: 'hook_missing_image_edit',
            envelope: {
              status: 'fatal_error',
              requestId: input.requestId,
              jobId: asyncJob.jobId,
              error: { code: 'FLOW_IMAGE_EDIT_UNSUPPORTED', message: msg },
            },
          }
        }
      }

      const projectRootDir =
        project.projectFolderPath?.trim() || path.join(getUserDataPath(), 'projects', input.projectId)
      const observedAccountId = getObservedFlowAccountId(this.getPreflightScope(provider))
      const flowRefs: FlowRefSnapshot[] = []
      const sentReferencesAudit: SentFlowReferenceAuditEntry[] = []
      const dispatchedTransportFileNames: string[] = []
      const sourceOrigins: Array<Record<string, unknown>> = [
        {
          refId: 'surgical_edit_source',
          editMode: 'surgical_edit',
          sourceMediaId,
          flowProjectId,
          surgicalInstruction: cleanInstruction,
          sourceTrigger: input.sourceTrigger ?? 'auto_qc_repair',
        },
      ]

      for (let idx = 0; idx < chosenSurgicalRefs.length; idx += 1) {
        const ref = chosenSurgicalRefs[idx]!
        if (!fs.existsSync(ref.localPath)) continue
        const liveSha = sha256OfFileCached(ref.localPath).sha256
        const sceneTrCfg: ReferenceTransportConfig =
          input.transportConfig ?? { maxLongEdgePx: 2560, ffmpegQscale: 2 }
        const sceneTrSig = sbTransportConfigSignature(sceneTrCfg)
        const uploadCacheKey = buildIngredientUploadCacheKey({
          sha256: liveSha,
          refId: ref.refId,
          version: ref.version,
          flowProjectId,
          accountId: observedAccountId,
        })
        const cachedTransport = getCachedIngredientTransport<ReferenceTransportAuditRecord>(
          uploadCacheKey,
          sceneTrSig,
        )
        const transport =
          cachedTransport &&
          cachedTransport.originalSha256 === liveSha &&
          fs.existsSync(cachedTransport.dispatchedToProvider.filePath)
            ? cachedTransport
            : await prepareAuditedReferenceTransport({
                sourceRefId: ref.refId,
                sourceNodeKind: ref.normalizedNodeKind,
                canonicalPath: ref.localPath,
                expectedCanonicalSha256: liveSha,
                projectRootDir,
                transportConfig: sceneTrCfg,
              })
        setCachedIngredientTransport(uploadCacheKey, transport, sceneTrSig)
        if (!fs.existsSync(transport.dispatchedToProvider.filePath)) continue
        const flowRefType = inferFlowRefTypeForNode(ref.normalizedNodeKind)
        dispatchedTransportFileNames.push(transport.dispatchedToProvider.fileName)
        flowRefs.push({
          id: `edit-ing-${idx + 1}-${ref.refId}`,
          name: ref.alias.replace(/^\[|\]$/g, ''),
          type: flowRefType,
          origin: 'project_folder',
          localPath: transport.dispatchedToProvider.filePath,
          fileHash: transport.dispatchedToProvider.sha256,
          approvalStatus: 'approved',
          reusable: true,
          uploadRightsConsented: true,
        })
        sentReferencesAudit.push({
          refId: ref.refId,
          alias: ref.alias,
          label: ref.label || ref.refId,
          fileName: ref.fileName,
          ingredientType: ref.ingredientType,
          sourceRole: ref.normalizedNodeKind,
          origin: ref.origin === 'user_official' ? 'user_official' : 'project_derived',
          hierarchyPriority: ref.hierarchyPriority,
          mandatoryOfficialIdentity: ref.mandatoryOfficialIdentity,
          selectionReason: 'surgical_edit_targeted_ref',
          belongsToChannelId: project.channelId ?? null,
          originalPath: ref.localPath,
          originalSha256: liveSha,
          dispatchedPath: transport.dispatchedToProvider.filePath,
          dispatchedSha256: transport.dispatchedToProvider.sha256,
          usedCdpDerivative: transport.dispatchedToProvider.usedDerivative,
        })
        sourceOrigins.push({
          refId: ref.refId,
          alias: ref.alias,
          fileName: ref.fileName,
          originalSha256: liveSha,
          sentFilePath: transport.dispatchedToProvider.filePath,
        })
      }

      const attachedAliases = chosenSurgicalRefs.map((r) => r.alias).filter(Boolean)
      const aliasHint =
        attachedAliases.length > 0
          ? ` Use the attached official reference (${attachedAliases.join(', ')}) strictly to match the corrected detail.`
          : ''
      const surgicalPrompt = /^Make ONLY these targeted/i.test(cleanInstruction)
        ? `${cleanInstruction}${aliasHint}`
        : `Edit ONLY what is requested below while keeping the exact camera framing, lighting, stage architecture, audience, background musicians, and all untouched areas completely identical and photorealistic.${aliasHint} Requested change: ${cleanInstruction}`

      const runRec = aiStudioRepository.getRun(input.runId)
      const matchedModelId =
        input.imageModel?.trim() ||
        runRec?.productionConfig?.sceneImageModel?.trim() ||
        runRec?.imageModel?.trim() ||
        DEFAULT_AI_STUDIO_IMAGE_MODEL

      if (ledgerAnchor) {
        const reservation = await reserveCostBeforeDispatch({
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          runId: input.runId,
          approvalId: ledgerAnchor.id,
          requestId: input.requestId,
          toolName: 'flow_generate_image',
          sceneNumber: input.sceneNumber,
          referenceId: input.sceneId,
          generatedImagesCount: 1,
          providerQuotedCredits: 0,
          isMock: false,
          reservedCredits: 0,
          reservedUsd: 0,
          initialStatus: 'reserved',
          metadata: {
            sceneId: input.sceneId,
            sceneCategory: resolvedSceneCategory,
            model: matchedModelId,
            editMode: 'surgical_edit',
            sourceMediaId,
            surgicalInstruction: cleanInstruction,
            sourceTrigger: input.sourceTrigger ?? 'auto_qc_repair',
            flowProjectId,
            flowProjectUrl: buildFlowProjectUrl(flowProjectId),
            ingredientCount: flowRefs.length,
            sentReferencesAudit,
          },
        })
        if (!reservation.ok) {
          await jobManager.failJob({
            jobId: asyncJob.jobId,
            errorCode: reservation.error.code,
            errorMessage: reservation.error.message,
          })
          return {
            ok: false,
            fallbackToFullRegenerate: false,
            reason: reservation.error.code,
            envelope: {
              status: 'retryable_error',
              requestId: input.requestId,
              jobId: asyncJob.jobId,
              error: reservation.error,
            },
          }
        }
      }

      await jobManager.recordCheckpoint({
        jobId: asyncJob.jobId,
        status: 'running',
        progressPercent: 15,
        stageLabel: `Enviando edição cirúrgica ${input.sceneId} no Google Flow (0 cr.)`,
        checkpoint: 'submitting_surgical_edit',
      })

      let submittedJobId = ''
      try {
        const submitResult = await provider.submitImageEdit({
          idempotencyKey: input.requestId,
          projectId: input.projectId,
          batchId: input.runId,
          sceneId: input.sceneId,
          sceneNumber: input.sceneNumber,
          flowProjectId,
          sourceMediaId,
          prompt: surgicalPrompt,
          references: flowRefs,
          settings: buildFlowSettings({
            imageModel: matchedModelId,
            aspectRatio: input.aspectRatio ?? '16:9',
            variants: 1,
            maxCreditsPerJob: 0,
          }),
          maxCreditsPerJob: 0,
          uploadRightsConsented: flowRefs.length > 0,
        })
        submittedJobId = submitResult.externalJobId
        await jobManager.recordCheckpoint({
          jobId: asyncJob.jobId,
          status: 'awaiting_provider',
          progressPercent: 25,
          stageLabel: `Editando cena ${input.sceneId} cirurgicamente no Flow (${submittedJobId})`,
          checkpoint: 'accepted_by_flow',
          providerJobId: submittedJobId,
        })
        await withSerializedDbMutation(
          () => {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: input.requestId,
              status: 'reserved',
              providerJobId: submittedJobId,
              metadataPatch: {
                editMode: 'surgical_edit',
                sourceMediaId,
                flowProjectId,
                submittedAt: new Date().toISOString(),
              },
            })
          },
          { flush: 'immediate' },
        )
      } catch (submitErr) {
        const msg = submitErr instanceof Error ? submitErr.message : String(submitErr)
        const isRateLimit = /\b429\b|rate\s*limit|too\s*many\s*requests|quota\s+exceeded/i.test(msg)
        const isBusy = /\b409\b|job_running|session\s+busy/i.test(msg)
        const isAuth = /\b401\b|\b403\b|not\s+authenticated|signed_out/i.test(msg)
        const errCode = isRateLimit
          ? 'FLOW_RATE_LIMITED'
          : isBusy
            ? 'FLOW_SESSION_BUSY'
            : isAuth
              ? 'FLOW_SESSION_NOT_AUTHENTICATED'
              : 'FLOW_SURGICAL_EDIT_FAILED'
        await withSerializedDbMutation(() => {
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: input.requestId,
            status: 'released',
            actualCredits: 0,
            generatedImagesCount: 0,
            errorCode: errCode,
            metadataPatch: { submitError: msg },
          })
        })
        await jobManager.failJob({ jobId: asyncJob.jobId, errorCode: errCode, errorMessage: msg })
        return {
          ok: false,
          fallbackToFullRegenerate: !isRateLimit && !isBusy && !isAuth,
          reason: errCode,
          envelope: {
            status: isRateLimit || isBusy ? 'retryable_error' : isAuth ? 'auth_expired' : 'fatal_error',
            requestId: input.requestId,
            jobId: asyncJob.jobId,
            error: { code: errCode, message: msg },
          },
        }
      }

      submittedSuccessfully = true
      const aliasToIngredient: BindFlowScenePromptResult['aliasToIngredient'] = {}
      for (const ing of chosenSurgicalRefs) {
        aliasToIngredient[ing.alias] = {
          refId: ing.refId,
          fileName: ing.fileName,
          label: ing.label,
          ingredientType: ing.ingredientType,
          mandatoryOfficialIdentity: ing.mandatoryOfficialIdentity,
        }
      }
      const surgicalPromptBinding: BindFlowScenePromptResult = {
        boundPrompt: surgicalPrompt,
        usedAliases: attachedAliases,
        orphanAliasesRemoved: [],
        aliasToIngredient,
        allLoadedAliasesReferenced: true,
        everyPromptAliasBackedByLoadedIngredient: true,
      }
      return {
        ok: true,
        context: {
          requestId: input.requestId,
          jobId: asyncJob.jobId,
          submittedJobId,
          submittedAt: new Date().toISOString(),
          timeoutMs: resolveFlowImagePollTimeoutMs(this.deps.maxPollTimeoutMs),
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          runId: input.runId,
          sceneNumber: input.sceneNumber,
          sceneId: input.sceneId,
          project,
          projectRootDir,
          graphRecord,
          desiredFlowProjectTitle: graphRecord.flowProjectTitle?.trim() || `Atlas AI Studio — ${project.name}`,
          resolvedBoundFlowProjectId: flowProjectId,
          selectedArtistProfile,
          resolvedSceneCategory,
          mandatoryAudit,
          finalSelectedSceneRefs: chosenSurgicalRefs,
          finalPromptBinding: surgicalPromptBinding,
          flowRefs,
          dispatchedTransportFileNames,
          sourceOrigins,
          sentReferencesAudit,
          officialIdentityPreserved: plan.officialIdentityPreserved,
          runtimeWarnings: [],
          sceneMeta,
          matchedModelId,
          quotedCredits: 0,
          creditsBefore: null,
          expectedFreeOnly: true,
          autoApproveOnQcPass: input.autoApproveOnQcPass ?? true,
          editMode: 'surgical_edit',
          sourceMediaId,
          surgicalInstruction: cleanInstruction,
        },
      }
    } finally {
      if (!submittedSuccessfully) {
        await provider.ensureSafeAcceptUploadRightsFalse().catch(() => undefined)
      }
      lease?.release()
      lease = null
    }
  }

  /**
   * Executa edição cirúrgica completa (submissão → espera → download como `v+1` → QC opcional → upgrade 4K em segundo plano).
   * Usado pelo botão manual "Ajuste cirúrgico" nos cards do Storyboard (P08).
   */
  async surgicalEditSceneFrame(
    input: SurgicalEditSceneFrameInput,
  ): Promise<ToolResultEnvelope> {
    const submitted = await this.submitSceneFrameSurgicalEditAsync(input)
    if (!submitted.ok) {
      return submitted.envelope
    }
    const ctx = submitted.context
    const provider = this.getProvider()
    const pollMs = this.deps.pollIntervalMs ?? 1_000
    const hardDeadline = Date.now() + 10 * 60_000
    let finalJob: FlowProviderJobResult = { externalJobId: ctx.submittedJobId, status: 'queued' }
    let consecutivePollErrors = 0

    while (Date.now() < hardDeadline) {
      try {
        finalJob = await provider.getJob(ctx.submittedJobId)
        consecutivePollErrors = 0
      } catch (pollErr) {
        const status = pollErr instanceof FlowPilotHttpError ? pollErr.status : null
        if (status === 404 || status === 401 || status === 403) throw pollErr
        consecutivePollErrors += 1
        if (consecutivePollErrors >= 8) throw pollErr
        await new Promise((r) => setTimeout(r, Math.min(10_000, 1_000 * consecutivePollErrors)))
        continue
      }
      if (
        finalJob.status === 'completed' ||
        finalJob.status === 'failed' ||
        finalJob.status === 'cancelled'
      ) {
        break
      }
      const isFlowDownloading =
        finalJob.providerRawStatus === 'downloading' ||
        finalJob.stageLabel === 'Baixando mídia do Flow'
      await new Promise((r) => setTimeout(r, isFlowDownloading ? Math.min(pollMs, 500) : pollMs))
    }

    const completed = await this.completeSceneInitialFrameDownload(ctx, finalJob, {
      runInlineQc: input.runQc !== false,
      autoApproveOnQcPass: input.autoApproveOnQcPass ?? true,
    })

    // Upgrade 4K não-bloqueante em segundo plano quando a edição produziu um novo remoteMediaId
    if (
      completed.status === 'ok' &&
      input.upgradeTo4kOnComplete !== false &&
      ctx.resolvedBoundFlowProjectId
    ) {
      const data = (completed.data ?? {}) as {
        asset?: AiStudioSceneAssetRecord
        remoteMediaId?: string | null
      }
      const newMediaId =
        (typeof data.remoteMediaId === 'string' && data.remoteMediaId.trim()) ||
        (typeof finalJob.assets?.[0]?.id === 'string' && finalJob.assets[0].id.trim()) ||
        ''
      if (data.asset?.id && newMediaId) {
        this.enqueueBackground4kUpgrade({
          ownerUserId: ctx.ownerUserId,
          projectId: ctx.projectId,
          runId: ctx.runId,
          assetId: data.asset.id,
          sceneId: ctx.sceneId,
          remoteMediaId: newMediaId,
          flowProjectId: ctx.resolvedBoundFlowProjectId,
        })
      }
    }

    return completed
  }

  /**
   * Avalia um frame inicial já existente em disco (ex.: pendente de revisão) usando o mesmo
   * agente de QC visual multimodal e as mesmas referências oficiais/aprovadas da cena.
   * Permite ao lote automático aprovar frames já bons sem desperdício de geração,
   * ou rejeitar e preparar o reparo de prompt para regeneração controlada.
   */
  async evaluateExistingSceneFrameQc(input: {
    ownerUserId: string
    projectId: string
    runId: string
    sceneNumber: number
    sceneId: string
    asset: AiStudioSceneAssetRecord
    promptUsed?: string
    pertinentRefIds?: string[]
    sceneCategory?: 'VOCAL_PERFORMANCE' | 'INSTRUMENTAL_PERFORMANCE' | 'NARRATIVE_BROLL'
    participants?: string[]
    instruments?: string[]
    autoApproveOnQcPass?: boolean
    sceneFrameQcOverride?: SceneFrameVisualQcEvaluator | null
  }): Promise<{
    decision: 'approved' | 'rejected' | 'inconclusive' | 'evaluator_technical_error'
    report: SceneFrameVisualQcReport
    correctedPrompt: string | null
    updatedAsset: AiStudioSceneAssetRecord
  }> {
    const plan = this.prepareSceneFrameDispatchPlan({
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
      runId: input.runId,
      sceneNumber: input.sceneNumber,
      sceneId: input.sceneId,
      prompt: input.promptUsed || input.asset.promptUsed || '',
      pertinentRefIds: input.pertinentRefIds,
      sceneCategory: input.sceneCategory,
      participants: input.participants,
      instruments: input.instruments,
    })
    const evaluator =
      input.sceneFrameQcOverride !== undefined ? input.sceneFrameQcOverride : this.getSceneFrameQc()
    const project = this.resolveFlowTargetProject(input.projectId)
    const projectRootDir = project?.projectFolderPath
      ? path.resolve(project.projectFolderPath)
      : path.join(process.cwd(), 'workspace', 'projects', input.projectId)
    const fallbackCategory: SceneIngredientCategory = plan.allowed
      ? plan.resolvedSceneCategory
      : input.sceneCategory === 'NARRATIVE_BROLL'
        ? 'broll'
        : input.sceneCategory === 'INSTRUMENTAL_PERFORMANCE'
          ? 'musician_solo'
          : 'singer_solo'
    const selectedRefs = plan.allowed ? plan.selectedIngredients : []

    let report: SceneFrameVisualQcReport
    let correctedPrompt: string | null = null

    if (!evaluator) {
      report = {
        inspectedAt: new Date().toISOString(),
        sceneId: input.sceneId,
        sceneNumber: input.sceneNumber,
        sceneCategory: fallbackCategory,
        inspectedVersion: input.asset.version,
        inspectedSha256: input.asset.sha256,
        decision: 'rejected',
        qcState: 'evaluator_technical_error',
        evaluatorFailure: true,
        overallScore: 0,
        artistDecharacterized: false,
        blocksLtx25: true,
        summary: 'Avaliador de QC visual multimodal indisponível para inspecionar frame existente.',
        rejectionReasons: ['Serviço de QC visual multimodal não configurado — reavaliação pendente sem regenerar imagem.'],
        checkedCriteria: [],
        recommendedPromptPatch: null,
        inspectedBy: 'antigravity_multimodal_scene_qc',
        comparedReferences: [],
      }
    } else if (!plan.allowed) {
      report = {
        inspectedAt: new Date().toISOString(),
        sceneId: input.sceneId,
        sceneNumber: input.sceneNumber,
        sceneCategory: fallbackCategory,
        inspectedVersion: input.asset.version,
        inspectedSha256: input.asset.sha256,
        decision: 'rejected',
        qcState: 'inconclusive',
        inconclusiveReason: plan.message,
        overallScore: 0,
        artistDecharacterized: false,
        blocksLtx25: true,
        summary: `Não foi possível validar continuidade visual da cena ${input.sceneId}: ${plan.message}`,
        rejectionReasons: [plan.message],
        checkedCriteria: [],
        recommendedPromptPatch: null,
        inspectedBy: 'antigravity_multimodal_scene_qc',
        comparedReferences: [],
      }
    } else {
      try {
        const outcome = await evaluator.evaluateSceneFrameImage({
          projectRootDir,
          runId: input.runId,
          sceneId: input.sceneId,
          sceneNumber: input.sceneNumber,
          sceneCategory: plan.resolvedSceneCategory,
          version: input.asset.version,
          generatedImagePath: input.asset.localPath,
          generatedSha256: input.asset.sha256,
          promptUsed: input.asset.promptUsed || plan.promptBinding.boundPrompt,
          framing: plan.sceneMeta.framing,
          cameraAngle: plan.sceneMeta.cameraAngle,
          spatialPosition: plan.sceneMeta.spatialPosition,
          participants: plan.sceneMeta.participants,
          instruments: plan.sceneMeta.instruments,
          sceneQcCriteria: plan.sceneMeta.sceneQcCriteria,
          referenceIngredients: selectedRefs,
          visualBible: aiStudioRepository.getLatestVisualBible(input.runId),
          artistProfile: plan.selectedArtistProfile,
        })
        report = outcome.report
        correctedPrompt = outcome.correctedPrompt ?? outcome.report.recommendedPromptPatch ?? null
      } catch (evalErr) {
        const evalErrMsg = evalErr instanceof Error ? evalErr.message : String(evalErr)
        report = {
          inspectedAt: new Date().toISOString(),
          sceneId: input.sceneId,
          sceneNumber: input.sceneNumber,
          sceneCategory: fallbackCategory,
          inspectedVersion: input.asset.version,
          inspectedSha256: input.asset.sha256,
          decision: 'rejected',
          qcState: 'evaluator_technical_error',
          evaluatorFailure: true,
          overallScore: 0,
          artistDecharacterized: false,
          blocksLtx25: true,
          summary: `Falha técnica do avaliador de QC visual multimodal (${evalErrMsg}) — frame preservado para reavaliação.`,
          rejectionReasons: [`Falha técnica do avaliador: ${evalErrMsg}`],
          checkedCriteria: [],
          recommendedPromptPatch: null,
          inspectedBy: 'antigravity_multimodal_scene_qc',
          comparedReferences: selectedRefs.map((r) => ({
            refId: r.refId,
            alias: r.alias,
            fileName: r.fileName,
            ingredientType: r.ingredientType,
          })),
        }
      }
    }

    const isEvaluatorError =
      report.evaluatorFailure === true || report.qcState === 'evaluator_technical_error'
    const isInconclusive = !isEvaluatorError && report.qcState === 'inconclusive'
    const qcRejected =
      !isEvaluatorError &&
      !isInconclusive &&
      (report.decision === 'rejected' || report.artistDecharacterized || report.blocksLtx25)
    const qcApproved = !isEvaluatorError && !isInconclusive && report.decision === 'approved' && !qcRejected
    const nextApprovalStatus: 'approved' | 'rejected' | 'pending' = qcRejected
      ? 'rejected'
      : qcApproved && input.autoApproveOnQcPass
        ? 'approved'
        : 'pending'

    const updatedAsset =
      (await withSerializedDbMutation(() => {
        const reviewed = aiStudioRepository.updateSceneAssetReview({
          assetId: input.asset.id,
          approvalStatus: nextApprovalStatus,
          pilotQcAccepted: qcApproved,
          qcReport: report as unknown as Record<string, unknown>,
        })
        if (!isEvaluatorError && !isInconclusive) {
          aiStudioRepository.recordDecisionEvent({
            ownerUserId: input.ownerUserId,
            projectId: input.projectId,
            runId: input.runId,
            channelId: project?.channelId ?? null,
            targetKind: 'scene',
            targetId: `${input.sceneId}_frame_v${input.asset.version}`,
            decision: qcApproved ? 'approved' : 'rejected',
            reason: qcApproved
              ? `QC Visual Multimodal (${report.overallScore}/100) aprovou frame existente: ${report.summary}`
              : `QC Visual Multimodal reprovou frame existente (${report.overallScore}/100): ${report.rejectionReasons.join(' | ')}`,
            diff: {
              sceneId: input.sceneId,
              sceneNumber: input.sceneNumber,
              assetId: input.asset.id,
              overallScore: report.overallScore,
              artistDecharacterized: report.artistDecharacterized,
              blocksLtx25: qcRejected,
            },
            actor: 'delegated_ai',
          })
        }
        return reviewed
      })) ?? {
        ...input.asset,
        approvalStatus: nextApprovalStatus,
        pilotQcAccepted: qcApproved,
        qcReport: report as unknown as Record<string, unknown>,
      }

    return {
      decision: isEvaluatorError
        ? 'evaluator_technical_error'
        : isInconclusive
          ? 'inconclusive'
          : qcApproved
            ? 'approved'
            : 'rejected',
      report,
      correctedPrompt,
      updatedAsset,
    }
  }

  /**
   * Etapa 1 não-bloqueante de vídeo B-roll no Veo/Google Flow:
   * valida frame aprovado, referências obrigatórias, modelo/modalidade gratuita e saldo,
   * adquire lease curto apenas para preflight + submissão, libera o lease imediatamente após receber
   * `providerJobId` e retorna contexto + timeout adequado (30 min para Veo Lower Priority / 15 min padrão).
   */
  /**
   * Resolve o projeto musical (`projects`) OU um projeto do Editor nativo (`editor_projects`),
   * eliminando `PROJECT_NOT_FOUND` em projetos independentes ou quando o Editor envia seu `editorProjectId`.
   */
  private resolveFlowTargetProject(
    projectId: string,
  ): ReturnType<typeof projectRepository.get> {
    const cleanId = String(projectId ?? '').trim()
    if (!cleanId) return null

    try {
      const musicProject = projectRepository.get(cleanId)
      if (musicProject) return musicProject
    } catch {
      /* fallback para editorRepository */
    }

    try {
      if (typeof editorRepository.getProject === 'function') {
        const editorProj = editorRepository.getProject(cleanId)
        if (editorProj) {
          if (editorProj.musicProjectId) {
            const linked = projectRepository.get(editorProj.musicProjectId)
            if (linked) return linked
          }
          let fallbackDir: string | null = null
          try {
            fallbackDir = path.join(getUserDataPath(), 'editor', editorProj.id, 'flow-expansion')
          } catch {
            fallbackDir = path.join(process.cwd(), 'workspace', 'editor-flow', editorProj.id)
          }
          const nowIso = new Date().toISOString()
          return {
            id: editorProj.id,
            name: editorProj.musicName || editorProj.name,
            description: 'Projeto do Editor Atlas Studio',
            channelId: editorProj.channelId ?? null,
            songLyrics: '',
            projectType: 'music',
            projectFolderPath: fallbackDir,
            createdAt: editorProj.createdAt ?? nowIso,
            updatedAt: editorProj.updatedAt ?? nowIso,
          } as NonNullable<ReturnType<typeof projectRepository.get>>
        }
      }
    } catch {
      /* ignora quando editorRepository não está inicializado em testes isolados */
    }

    return null
  }

  async submitBrollVideoAsync(
    input: GenerateBrollVideoInput,
  ): Promise<
    | { ok: true; context: SubmittedBrollVideoJobContext }
    | { ok: false; envelope: ToolResultEnvelope }
  > {
    const project = this.resolveFlowTargetProject(input.projectId)
    if (!project) {
      return {
        ok: false,
        envelope: {
          status: 'fatal_error',
          requestId: input.requestId,
          error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
        },
      }
    }

    let resolvedInitialFramePath = input.initialFramePath?.trim() || null
    const requireApprovedFrame = input.requireApprovedFrame !== false
    const latestFrameAsset =
      aiStudioRepository
        .listSceneAssetsByRun(input.runId, input.ownerUserId)
        .filter((a) => a.sceneNumber === input.sceneNumber && a.assetRole === 'frame_image')
        .sort((a, b) => b.version - a.version || b.createdAt.localeCompare(a.createdAt))[0] ?? null

    if (requireApprovedFrame) {
      if (!latestFrameAsset || !latestFrameAsset.localPath || !fs.existsSync(latestFrameAsset.localPath)) {
        return {
          ok: false,
          envelope: {
            status: 'needs_approval',
            requestId: input.requestId,
            error: {
              code: 'BROLL_APPROVED_FRAME_REQUIRED',
              message: `Vídeo B-roll bloqueado para a cena ${input.sceneId}: gere e aprove o frame inicial antes de gerar o vídeo.`,
            },
          },
        }
      }
      const frameEligibility = evaluateSceneFrameLtx25Eligibility(latestFrameAsset)
      if (latestFrameAsset.approvalStatus === 'rejected' || !frameEligibility.allowed) {
        return {
          ok: false,
          envelope: {
            status: 'conflict',
            requestId: input.requestId,
            error: {
              code: 'BROLL_FRAME_REJECTED_BLOCKED',
              message: `Vídeo B-roll bloqueado para a cena ${input.sceneId}: o frame inicial foi reprovado (${frameEligibility.reason || 'rejeitado no QC'}). Regenere e aprove o frame antes de gerar o vídeo.`,
            },
            data: { frameAssetId: latestFrameAsset.id, frameEligibility },
          },
        }
      }
      if (latestFrameAsset.approvalStatus !== 'approved') {
        return {
          ok: false,
          envelope: {
            status: 'needs_approval',
            requestId: input.requestId,
            error: {
              code: 'BROLL_APPROVED_FRAME_REQUIRED',
              message: `Vídeo B-roll bloqueado para a cena ${input.sceneId}: o frame inicial ainda aguarda aprovação/QC antes de liberar o vídeo.`,
            },
            data: { frameAssetId: latestFrameAsset.id, approvalStatus: latestFrameAsset.approvalStatus },
          },
        }
      }
      const decodableCheck = isImageFileDecodable(latestFrameAsset.localPath)
      if (!decodableCheck.decodable) {
        return {
          ok: false,
          envelope: {
            status: 'conflict',
            requestId: input.requestId,
            error: {
              code: 'BROLL_FRAME_CORRUPTED_BLOCKED',
              message: `Vídeo B-roll bloqueado para a cena ${input.sceneId}: o frame inicial em disco está corrompido ou ilegível (${decodableCheck.reason || 'falha de decodificação'}). Regenere o frame antes de gerar o vídeo.`,
            },
            data: { frameAssetId: latestFrameAsset.id, decodableCheck },
          },
        }
      }
      resolvedInitialFramePath = latestFrameAsset.localPath
    }

    const sceneRow = aiStudioRepository
      .listStoryboardScenes(input.runId, input.ownerUserId)
      .find((s) => s.sceneNumber === input.sceneNumber)
    const sceneAttrs =
      sceneRow?.attributes && typeof sceneRow.attributes === 'object'
        ? (sceneRow.attributes as Record<string, unknown>)
        : {}
    const sceneRefIds = Array.isArray(sceneAttrs.referenceIds)
      ? sceneAttrs.referenceIds.map((v) => String(v ?? '').trim()).filter(Boolean)
      : []

    if (sceneRefIds.length > 0) {
      const refPlan = this.prepareSceneFrameDispatchPlan({
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        runId: input.runId,
        sceneNumber: input.sceneNumber,
        sceneId: input.sceneId,
        prompt: sceneRow?.flowPrompt || input.prompt,
        pertinentRefIds: sceneRefIds,
        sceneCategory: 'NARRATIVE_BROLL',
      })
      if (!refPlan.allowed) {
        return {
          ok: false,
          envelope: {
            status: refPlan.status,
            requestId: input.requestId,
            error: {
              code: refPlan.errorCode,
              message: `Vídeo B-roll bloqueado para a cena ${input.sceneId}: referências visuais obrigatórias inválidas ou ausentes — ${refPlan.message}`,
            },
            data: refPlan.data,
          },
        }
      }
    }

    const selectedArtistProfile = project.channelId
      ? aiStudioRepository.getArtistProfileByChannel(project.channelId, input.ownerUserId)
      : null
    const otherArtistProfiles = aiStudioRepository
      .listAllArtistProfiles(input.ownerUserId)
      .filter((p) => !project.channelId || p.channelId !== project.channelId)
    const bindingCheck = validateArtistBindingForImageGeneration({
      selectedChannelId: project.channelId ?? null,
      selectedArtistProfile,
      otherArtistProfiles,
      targetKind: 'scene_frame',
      requiresSingerIdentity: false,
      requiresBandIdentity: false,
      candidateIngredientPaths: resolvedInitialFramePath ? [resolvedInitialFramePath] : [],
      promptText: input.prompt,
      fileExistsFn: (p) => fs.existsSync(p),
    })
    if (!bindingCheck.allowed) {
      return {
        ok: false,
        envelope: {
          status: 'conflict',
          requestId: input.requestId,
          error: {
            code: bindingCheck.errorCode ?? 'CROSS_ARTIST_REFERENCE_CONTAMINATION_BLOCKED',
            message: bindingCheck.message,
          },
          data: { contaminatedPaths: bindingCheck.contaminatedPaths },
        },
      }
    }

    const jobManager = this.deps.asyncJobManager ?? defaultAiStudioAsyncJobManager
    const asyncJob = await jobManager.createOrResumeJob({
      requestId: input.requestId,
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
      runId: input.runId,
      toolName: 'flow_generate_broll',
      targetRefId: input.sceneId,
      sceneNumber: input.sceneNumber,
      initialStageLabel: `Preparando B-roll ${input.sceneId}`,
    })

    const provider = this.getProvider()
    let lease: ReturnType<typeof acquireFlowSessionLease> | null = null
    try {
      lease = acquireFlowSessionLease('video_queue', 60_000)
    } catch (leaseErr) {
      const msg = leaseErr instanceof Error ? leaseErr.message : 'Sessão Flow ocupada.'
      await jobManager.failJob({ jobId: asyncJob.jobId, errorCode: 'FLOW_SESSION_BUSY', errorMessage: msg })
      return {
        ok: false,
        envelope: {
          status: 'retryable_error',
          requestId: input.requestId,
          jobId: asyncJob.jobId,
          error: { code: 'FLOW_SESSION_BUSY', message: msg },
        },
      }
    }

    let submittedSuccessfully = false
    try {
      const preflightScope = this.getPreflightScope(provider)
      const runRec = aiStudioRepository.getRun(input.runId)
      const requestedModel = input.videoModel?.trim() || runRec?.brollModel?.trim() || undefined
      const requestedDuration = input.durationSec ?? 8
      const expectedFreeOnly =
        input.expectedFreeOnly === true ||
        runRec?.productionConfig?.flowModality === 'free_only' ||
        input.maxCreditsPerJob === 0
      const preflightModelKey = `video:${requestedModel || 'default'}|dur=${requestedDuration}|res=${input.resolution ?? ''}`

      const activeRevision = getDefaultFlowCompatStore().getActiveRevision()
      const precheckHealthCompat = await this.ensureCompatibleFlowPilot(
        provider,
        false,
        { allowBusyRemoteJob: input.allowBusyRemoteJob, skipSelftest: true },
      )
      if (!precheckHealthCompat.ok) {
        const isRetryableCompat =
          precheckHealthCompat.code === 'FLOW_SESSION_BUSY' ||
          precheckHealthCompat.code === 'FLOW_SELFTEST_TRANSIENT_ERROR'
        await jobManager.failJob({
          jobId: asyncJob.jobId,
          errorCode: precheckHealthCompat.code,
          errorMessage: precheckHealthCompat.message,
        })
        return {
          ok: false,
          envelope: {
            status: isRetryableCompat ? 'retryable_error' : 'fatal_error',
            requestId: input.requestId,
            jobId: asyncJob.jobId,
            error: { code: precheckHealthCompat.code, message: precheckHealthCompat.message },
          },
        }
      }

      const buildVideoPreflightKeyInput = () => ({
        scope: preflightScope,
        namespace: 'scene_video',
        flowPilotVersion: precheckHealthCompat.version,
        compatRevision: activeRevision,
        accountId: getObservedFlowAccountId(preflightScope),
        modelId: preflightModelKey,
        expectedFreeOnly,
      })

      const isValidVideoPreflight = (
        p: SceneVideoPreflightPayload | null | undefined,
      ): p is SceneVideoPreflightPayload =>
        Boolean(p && typeof p.matchedModelId === 'string' && p.matchedModelId.trim().length > 0)

      const cachedVideoPreflight = getValidFlowPreflight<SceneVideoPreflightPayload>(
        buildVideoPreflightKeyInput(),
      )?.payload
      let videoPreflight: SceneVideoPreflightPayload | null = isValidVideoPreflight(
        cachedVideoPreflight,
      )
        ? cachedVideoPreflight
        : null
      let videoPreflightCacheHit = videoPreflight !== null

      if (!videoPreflight) {
        type VideoPreflightOutcome =
          | { ok: true; payload: SceneVideoPreflightPayload; cacheHit: boolean }
          | { ok: false; envelope: ToolResultEnvelope }

        const outcome: VideoPreflightOutcome = await withFlowPilotPreflightLock(async () => {
          const rechecked = getValidFlowPreflight<SceneVideoPreflightPayload>(buildVideoPreflightKeyInput())
          if (rechecked && isValidVideoPreflight(rechecked.payload)) {
            return { ok: true as const, payload: rechecked.payload, cacheHit: true }
          }

          const dedupeKey = buildFlowPreflightCacheKey(buildVideoPreflightKeyInput())
          return runDedupedFlowPreflight<VideoPreflightOutcome>(dedupeKey, async () => {
            const shouldVerifyDom = input.verifyDomSelectors ?? this.deps.verifyDomSelectorsOnStart ?? true
            const compatRes = shouldVerifyDom
              ? await this.ensureCompatibleFlowPilot(provider, true, {
                  allowBusyRemoteJob: input.allowBusyRemoteJob,
                })
              : precheckHealthCompat
            if (!compatRes.ok) {
              const isRetryableCompat =
                compatRes.code === 'FLOW_SESSION_BUSY' ||
                compatRes.code === 'FLOW_SELFTEST_TRANSIENT_ERROR'
              return {
                ok: false as const,
                envelope: {
                  status: isRetryableCompat ? 'retryable_error' : 'fatal_error',
                  requestId: input.requestId,
                  jobId: asyncJob.jobId,
                  error: { code: compatRes.code, message: compatRes.message },
                },
              }
            }

            let caps: FlowProviderCapabilities
            try {
              const capFn = provider.capabilities.bind(provider) as (opts: {
                forceRefresh?: boolean
                probeMode?: 'quick' | 'full'
                skipProjects?: boolean
                skipDoctor?: boolean
                knownHealth?: { ok: boolean; version: string | null } | null
              }) => Promise<FlowProviderCapabilities>
              caps = await capFn({
                forceRefresh: true,
                probeMode: 'quick',
                skipProjects: true,
                knownHealth: compatRes.health,
              })
              const hasAnyVideoModel =
                (caps.imageToVideo.discoveredModels?.length ?? 0) > 0 ||
                (caps.directVideo.discoveredModels?.length ?? 0) > 0 ||
                (caps.imageToVideo.models?.length ?? 0) > 0 ||
                (caps.directVideo.models?.length ?? 0) > 0
              if (!caps.busyWithRunningJob && !hasAnyVideoModel) {
                caps = await capFn({
                  forceRefresh: true,
                  probeMode: 'full',
                  skipProjects: true,
                  knownHealth: compatRes.health,
                })
              }
            } catch (capsErr) {
              if (isFlowSessionBusyError(capsErr)) {
                return {
                  ok: false as const,
                  envelope: {
                    status: 'retryable_error',
                    requestId: input.requestId,
                    jobId: asyncJob.jobId,
                    error: {
                      code: 'FLOW_SESSION_BUSY',
                      message:
                        capsErr instanceof Error
                          ? capsErr.message
                          : 'Sessão do Google Flow ocupada consultando modelos de vídeo.',
                    },
                  },
                }
              }
              throw capsErr
            }

            const hasLiveVideoModels =
              (caps.imageToVideo.discoveredModels?.length ?? 0) > 0 ||
              (caps.directVideo.discoveredModels?.length ?? 0) > 0
            if (caps.busyWithRunningJob && !hasLiveVideoModels) {
              return {
                ok: false as const,
                envelope: {
                  status: 'retryable_error',
                  requestId: input.requestId,
                  jobId: asyncJob.jobId,
                  error: {
                    code: 'FLOW_SESSION_BUSY',
                    message:
                      'Sessão do Google Flow ocupada executando outro job (/models retornou job_running).',
                  },
                },
              }
            }

            const mergeFlowModels = (
              ...lists: Array<typeof caps.imageToVideo.models | undefined>
            ) => {
              const merged = new Map<string, (typeof caps.imageToVideo.models)[number]>()
              for (const list of lists) {
                for (const m of list ?? []) {
                  const key = m.id.trim().toLowerCase()
                  if (!key) continue
                  if (!merged.has(key)) merged.set(key, m)
                }
              }
              return Array.from(merged.values())
            }
            const availableVideoModels = mergeFlowModels(
              caps.imageToVideo.discoveredModels,
              caps.directVideo.discoveredModels,
              caps.imageToVideo.models,
              caps.directVideo.models,
            )

            const strictVideoModel = resolveStrictVideoModelForAccount(
              requestedModel,
              availableVideoModels,
              {
                durationSec: requestedDuration,
                resolution: input.resolution ?? undefined,
                expectedFreeOnly,
                requireConfirmedCost: false,
              },
            )
            if (!strictVideoModel.ok) {
              invalidateFlowPreflightForError(strictVideoModel.code, null, strictVideoModel.message)
              return {
                ok: false as const,
                envelope: {
                  status: 'fatal_error',
                  requestId: input.requestId,
                  jobId: asyncJob.jobId,
                  error: { code: strictVideoModel.code, message: strictVideoModel.message },
                  data: {
                    requestedModel: strictVideoModel.requestedModel,
                    availableVideoModels: strictVideoModel.availableModels,
                    quotedCredits: strictVideoModel.quotedCredits ?? null,
                    noAutomaticFallbackApplied: true,
                  },
                },
              }
            }

            const matchedModelOpt = strictVideoModel.model
            const supportedDurations = matchedModelOpt.durations ?? [8]
            const resolvedDuration =
              input.durationSec && supportedDurations.includes(input.durationSec)
                ? input.durationSec
                : supportedDurations.includes(8)
                  ? 8
                  : supportedDurations[0] ?? 8

            const baseQuoted =
              resolveVariantCreditQuote(matchedModelOpt.credits, {
                durationSec: resolvedDuration,
                resolution: input.resolution,
              }) ??
              quoteModelCredits(matchedModelOpt.credits, resolvedDuration) ??
              strictVideoModel.quotedCredits

            const freshVideoBalance = caps.credits?.flowBalance?.credits ?? null
            const liveCreditsRes =
              freshVideoBalance != null
                ? caps.credits
                : typeof provider.getCredits === 'function'
                  ? await provider.getCredits(true).catch(() => caps.credits)
                  : caps.credits
            const creditsBeforeVal = liveCreditsRes?.flowBalance?.credits ?? freshVideoBalance

            const detectedAccountId =
              extractFlowAccountIdentity(liveCreditsRes, caps) ??
              getObservedFlowAccountId(preflightScope)
            const resolvedVer = compatRes.version ?? caps.flowPilotVersion ?? null
            observeFlowPilotInstance(preflightScope, {
              version: resolvedVer,
              accountId: detectedAccountId,
            })

            const payload: SceneVideoPreflightPayload = {
              matchedModelId: matchedModelOpt.id,
              duration: resolvedDuration,
              supportedDurations,
              baseQuotedCredits: baseQuoted,
              creditsBefore: creditsBeforeVal,
              compatRevision: compatRes.revision,
              accountId: detectedAccountId,
            }
            recordFlowPreflightSuccess(
              {
                scope: preflightScope,
                namespace: 'scene_video',
                flowPilotVersion: resolvedVer,
                compatRevision: activeRevision,
                accountId: detectedAccountId,
                modelId: preflightModelKey,
                expectedFreeOnly,
              },
              payload,
            )
            return { ok: true as const, payload, cacheHit: false }
          })
        })

        if (!outcome.ok) {
          if (outcome.envelope.error) {
            await jobManager.failJob({
              jobId: asyncJob.jobId,
              errorCode: outcome.envelope.error.code,
              errorMessage: outcome.envelope.error.message,
            })
          }
          return { ok: false, envelope: outcome.envelope }
        }
        videoPreflight = outcome.payload
        videoPreflightCacheHit = outcome.cacheHit
      }

      const matchedModel = {
        id: videoPreflight.matchedModelId?.trim() || requestedModel?.trim() || videoPreflight.matchedModelId,
        durations: videoPreflight.supportedDurations,
      }
      const duration = videoPreflight.duration
      const baseQuotedCredits = videoPreflight.baseQuotedCredits
      const creditsBefore = videoPreflight.creditsBefore
      const observedAccountId = videoPreflight.accountId || getObservedFlowAccountId(preflightScope)

      const chosenDownloadQuality: FlowVideoDownloadQuality = input.downloadQuality ?? 'original'
      if (chosenDownloadQuality !== 'original' && input.authorizePaidUpscale === false) {
        const msg = `Upscale ${chosenDownloadQuality.toUpperCase()} explicitamente desabilitado (authorizePaidUpscale=false) para a cena ${input.sceneId}.`
        await jobManager.failJob({
          jobId: asyncJob.jobId,
          errorCode: 'VIDEO_UPSCALE_DISABLED',
          errorMessage: msg,
        })
        return {
          ok: false,
          envelope: {
            status: 'fatal_error',
            requestId: input.requestId,
            jobId: asyncJob.jobId,
            error: { code: 'VIDEO_UPSCALE_DISABLED', message: msg },
          },
        }
      }
      const downloadQualityMeta = FLOW_VIDEO_DOWNLOAD_QUALITY_META[chosenDownloadQuality]
      const estimatedUpscaleCredits = downloadQualityMeta.upscaleCreditsEstimate
      const totalQuotedCredits =
        baseQuotedCredits != null ? baseQuotedCredits + estimatedUpscaleCredits : null

      // A escolha do modelo e da resolução pelo usuário autoriza a execução no Google Flow.
      // O saldo global compartilhado é informativo e nunca bloqueia localmente antes do Google validar.

      const hasPersistedRun = Boolean(input.approval || aiStudioRepository.getRun(input.runId))
      const ledgerAnchor = hasPersistedRun
        ? input.approval ??
          aiStudioRepository.ensureRunExecutionLedgerAnchor({
            ownerUserId: input.ownerUserId,
            projectId: input.projectId,
            runId: input.runId,
          })
        : null

      const projectRootDir = project.projectFolderPath
        ? path.resolve(project.projectFolderPath)
        : path.join(process.cwd(), 'workspace', 'projects', project.id)
      const graphRec = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)
      const boundFlowProjectId = input.flowProjectId ?? graphRec?.flowProjectId ?? undefined

      const creditBudget = input.videoCreditBudget
      let budgetRefusal: { code: string; message: string } | null = null
      if (creditBudget && !ledgerAnchor) {
        budgetRefusal = { code: 'CREDIT_BUDGET_INVALID', message: 'Sem produção registrada não há como controlar o teto de créditos.' }
      } else if (creditBudget && chosenDownloadQuality !== 'original') {
        budgetRefusal = { code: 'CREDIT_BUDGET_INVALID', message: 'O teto de créditos cobre somente o download original, sem upscale.' }
      } else if (ledgerAnchor) {
        const reservation = await reserveCostBeforeDispatch(
          {
            ownerUserId: input.ownerUserId,
            projectId: input.projectId,
            runId: input.runId,
            approvalId: ledgerAnchor.id,
            requestId: input.requestId,
            toolName: 'flow_generate_broll',
            sceneNumber: input.sceneNumber,
            referenceId: input.sceneId,
            generatedVideosCount: 1,
            providerQuotedCredits: totalQuotedCredits ?? 0,
            isMock: false,
            reservedCredits: totalQuotedCredits ?? 0,
            reservedUsd: 0,
            initialStatus: 'reserved',
            metadata: {
              sceneId: input.sceneId,
              model: matchedModel.id,
              duration,
              downloadQuality: chosenDownloadQuality,
              baseQuotedCredits,
              quotedCreditsKnown: totalQuotedCredits != null,
              estimatedUpscaleCredits,
              flowBalanceBefore: creditsBefore,
              flowProjectId: boundFlowProjectId ?? null,
              flowProjectUrl: buildFlowProjectUrl(boundFlowProjectId ?? null),
              accountId: observedAccountId,
              ...(creditBudget ? { creditBudgetId: creditBudget.id } : {}),
            },
          },
          () => {
            // Conferência e reserva na mesma seção serializada: dois envios não disputam o mesmo saldo.
            if (!creditBudget) return true
            budgetRefusal = checkVideoCreditBudget({
              budget: creditBudget,
              requestId: input.requestId,
              quotedCredits: totalQuotedCredits,
              entries: aiStudioRepository.listCostLedgerByRun(input.runId),
            })
            return !budgetRefusal
          },
        )
        if (!reservation.ok) {
          await jobManager.failJob({
            jobId: asyncJob.jobId,
            errorCode: reservation.error.code,
            errorMessage: reservation.error.message,
          })
          return {
            ok: false,
            envelope: {
              status: 'retryable_error',
              requestId: input.requestId,
              jobId: asyncJob.jobId,
              error: reservation.error,
            },
          }
        }
      }
      const refusal = budgetRefusal as { code: string; message: string } | null
      if (refusal) {
        await jobManager.failJob({ jobId: asyncJob.jobId, errorCode: refusal.code, errorMessage: refusal.message })
        return {
          ok: false,
          envelope: { status: 'fatal_error', requestId: input.requestId, jobId: asyncJob.jobId, error: refusal },
        }
      }

      let dispatchedStartFrame: string | null = null
      const sourceOrigins: Array<Record<string, unknown>> = []
      if (resolvedInitialFramePath && fs.existsSync(resolvedInitialFramePath)) {
        const frameBuf = fs.readFileSync(resolvedInitialFramePath)
        const frameSha = sha256Buffer(frameBuf)
        const startFrameTrCfg: ReferenceTransportConfig = { maxLongEdgePx: 2560, ffmpegQscale: 2 }
        const startFrameTrSig = sbTransportConfigSignature(startFrameTrCfg)
        const startFrameUploadCacheKey = buildIngredientUploadCacheKey({
          sha256: frameSha,
          refId: `${input.sceneId}-startframe`,
          version: latestFrameAsset?.version ?? 1,
          flowProjectId: boundFlowProjectId ?? null,
          accountId: observedAccountId,
        })
        const cachedStartTr = getCachedIngredientTransport<ReferenceTransportAuditRecord>(
          startFrameUploadCacheKey,
          startFrameTrSig,
        )
        const tr =
          cachedStartTr &&
          cachedStartTr.originalSha256 === frameSha &&
          fs.existsSync(cachedStartTr.dispatchedToProvider.filePath)
            ? cachedStartTr
            : await prepareAuditedReferenceTransport({
                sourceRefId: `${input.sceneId}-startframe`,
                canonicalPath: resolvedInitialFramePath,
                expectedCanonicalSha256: frameSha,
                projectRootDir,
                transportConfig: startFrameTrCfg,
              })
        setCachedIngredientTransport(startFrameUploadCacheKey, tr, startFrameTrSig)
        dispatchedStartFrame = tr.dispatchedToProvider.filePath
        await withSerializedDbMutation(() => {
          const origReg = flowImagesRegistry.registerImage({
            projectId: input.projectId,
            localPath: resolvedInitialFramePath!,
            name: `${input.sceneId} start frame`,
            tagKey: `${input.sceneId.toLowerCase()}_start_frame`,
            type: 'cenario',
            origin: 'project_folder',
            approvalStatus: 'approved',
            reusable: true,
          })
          flowImagesRegistry.updateImageMeta(origReg.id, { uploadRightsConsented: true })
          if (
            dispatchedStartFrame &&
            path.resolve(dispatchedStartFrame) !== path.resolve(resolvedInitialFramePath!)
          ) {
            const cdpReg = flowImagesRegistry.registerImage({
              projectId: input.projectId,
              localPath: dispatchedStartFrame,
              name: `${input.sceneId} start frame CDP transport`,
              tagKey: `${input.sceneId.toLowerCase()}_start_frame`,
              type: 'cenario',
              origin: 'project_folder',
              approvalStatus: 'approved',
              reusable: false,
            })
            flowImagesRegistry.updateImageMeta(cdpReg.id, { uploadRightsConsented: true })
          }
        })
        sourceOrigins.push({
          role: 'initial_frame',
          originalPath: resolvedInitialFramePath,
          originalSha256: frameSha,
          sentFilePath: tr.dispatchedToProvider.filePath,
          sentSha256: tr.dispatchedToProvider.sha256,
          uploadCacheKey: startFrameUploadCacheKey,
        })
      }

      await jobManager.recordCheckpoint({
        jobId: asyncJob.jobId,
        status: 'awaiting_provider',
        progressPercent: 30,
        stageLabel: `Submetendo vídeo Veo ${input.sceneId} (${matchedModel.id})`,
        checkpoint: 'submit_video',
      })

      const resolutionForFlow = ''
      const durationForFlow = (matchedModel.durations ?? []).length > 0 ? duration : 0
      const startFrameFileName = dispatchedStartFrame ? path.basename(dispatchedStartFrame) : null
      const veoArtisticContext = buildRunPhotorealismContextForScene(input.runId)
      const effectiveVeoPrompt = applyGlobalVeo3RealismPolicy({
        prompt: input.prompt,
        artisticContext: veoArtisticContext,
      }).prompt
      let submittedJobId = ''
      let resolvedVideoFlowProjectId: string | null = boundFlowProjectId ?? null
      const submittedAtIso = new Date().toISOString()
      try {
        const submitResult = await provider.submitVideo({
          idempotencyKey: input.requestId,
          projectId: input.projectId,
          batchId: input.runId,
          sceneId: input.sceneId,
          sceneNumber: input.sceneNumber,
          mode: dispatchedStartFrame ? 'image_to_video' : 'direct_video',
          prompt: effectiveVeoPrompt,
          sourceImagePath: dispatchedStartFrame,
          references: [],
          settings: buildFlowSettings({
            videoModel: matchedModel.id,
            aspectRatio: input.aspectRatio ?? '16:9',
            durationSec: durationForFlow,
            resolution: resolutionForFlow,
            videoDownloadQuality: chosenDownloadQuality,
            // Com teto pago, o limite enviado é o próprio preço cotado: qualquer aumento é recusado pelo FlowPilot.
            ...(expectedFreeOnly
              ? { maxCreditsPerJob: 0 }
              : creditBudget && totalQuotedCredits != null
                ? { maxCreditsPerJob: Math.floor(Math.min(creditBudget.maxCreditsPerJob, totalQuotedCredits)) }
                : {}),
          }),
          flowProjectId: boundFlowProjectId,
          flowNewProjectTitle: !boundFlowProjectId
            ? input.flowNewProjectTitle?.trim() || graphRec?.flowProjectTitle?.trim() || `Atlas AI Studio — ${project.name}`
            : undefined,
          uploadRightsConsented: input.uploadRightsConsented ?? true,
        })
        submittedJobId = submitResult.externalJobId
        if (!resolvedVideoFlowProjectId && submitResult.resolvedFlowProjectId) {
          resolvedVideoFlowProjectId = submitResult.resolvedFlowProjectId
        }
        if (resolvedVideoFlowProjectId) {
          recordCanonicalFlowProjectBinding({
            runId: input.runId,
            projectId: input.projectId,
            flowProjectId: resolvedVideoFlowProjectId,
            flowProjectTitle: submitResult.resolvedFlowProjectTitle ?? null,
            accountId: observedAccountId,
            jobId: submittedJobId,
            reason: 'broll_video_job_submitted',
          })
        }
        await jobManager.recordCheckpoint({
          jobId: asyncJob.jobId,
          status: 'awaiting_provider',
          progressPercent: 0,
          stageLabel:
            submitResult.status === 'running'
              ? `Gerando vídeo B-roll no Veo (${submittedJobId})`
              : `Solicitação Veo aceita — aguardando vaga na fila (${submittedJobId})`,
          checkpoint: submitResult.status === 'running' ? 'provider_stage:running' : 'accepted_by_flow',
          providerJobId: submittedJobId,
        })
        await withSerializedDbMutation(
          () => {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: input.requestId,
              status: 'reserved',
              providerJobId: submittedJobId,
              metadataPatch: {
                flowProjectId: resolvedVideoFlowProjectId,
                flowProjectUrl: buildFlowProjectUrl(resolvedVideoFlowProjectId),
                startFrameFileName,
                submittedAt: submittedAtIso,
                promptFingerprint: effectiveVeoPrompt.slice(0, 280),
              },
            })
          },
          { flush: 'immediate' },
        )
      } catch (submitErr) {
        const msg = submitErr instanceof Error ? submitErr.message : String(submitErr)
        const rawCode =
          submitErr && typeof submitErr === 'object' && typeof (submitErr as { code?: unknown }).code === 'string'
            ? String((submitErr as { code: string }).code)
            : null
        const isAmbiguous = Boolean(submittedJobId) || /abort|timed?\s*out|timeout|econnreset|socket hang up|fetch failed|não retornou um id de job/i.test(msg)
        const isRateLimit = /\b429\b|rate\s*limit|too\s*many\s*requests|usage\s+limit\s+reached|quota\s+exceeded/i.test(msg)
        const isInsufficientCredits =
          rawCode?.toLowerCase() === 'insufficient_credits' ||
          rawCode?.toLowerCase() === 'insufficient_balance' ||
          /\bflow_insufficient_credits\b|insufficient\s+credits|not\s+enough\s+credits|out\s+of\s+credits|saldo\s+insuficiente|sem\s+cr[eé]ditos/i.test(msg)
        const isPlanBenefitExhausted =
          rawCode?.toLowerCase() === 'plan_benefit_exhausted' ||
          /\bflow_plan_benefit_exhausted\b|plan\s+benefit\s+exhausted|benefit\s+exhausted|benef[ií]cio\s+do\s+plano\s+esgotado/i.test(msg)
        const isAuthErr = /\b401\b|\b403\b|not\s+authenticated|unauthenticated|sess[aã]o\s+expirada|login\s+required/i.test(msg)
        const isBusy = /\b409\b|job_running|session\s+busy|another\s+job\s+is\s+running/i.test(msg)
        const errCode = isAmbiguous
          ? 'SUBMIT_VIDEO_TRANSPORT_ERROR'
          : isBusy
            ? 'FLOW_SESSION_BUSY'
            : isRateLimit
              ? 'FLOW_RATE_LIMITED'
              : isAuthErr
                ? 'FLOW_SESSION_NOT_AUTHENTICATED'
                : isInsufficientCredits
                  ? 'FLOW_INSUFFICIENT_CREDITS'
                  : isPlanBenefitExhausted
                    ? 'FLOW_PLAN_BENEFIT_EXHAUSTED'
                    : 'FLOWPILOT_VIDEO_SUBMIT_REJECTED'
        if (isAuthErr || isInsufficientCredits || isPlanBenefitExhausted) {
          invalidateFlowPreflightForError(errCode, rawCode, msg)
        }
        await withSerializedDbMutation(() => {
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: input.requestId,
            status: isAmbiguous ? 'uncertain_needs_reconciliation' : 'released',
            actualCredits: isAmbiguous ? null : 0,
            generatedVideosCount: isAmbiguous ? 1 : 0,
            errorCode: errCode,
            metadataPatch: {
              submitError: msg,
              flowProjectId: resolvedVideoFlowProjectId,
              flowProjectUrl: buildFlowProjectUrl(resolvedVideoFlowProjectId),
              startFrameFileName,
              submittedAt: submittedAtIso,
              promptFingerprint: effectiveVeoPrompt.slice(0, 280),
            },
          })
        })
        await jobManager.failJob({ jobId: asyncJob.jobId, errorCode: errCode, errorMessage: msg })
        return {
          ok: false,
          envelope: {
            status: isAmbiguous || isRateLimit || isBusy ? 'retryable_error' : isAuthErr ? 'auth_expired' : 'fatal_error',
            requestId: input.requestId,
            jobId: asyncJob.jobId,
            error: { code: errCode, message: msg },
            data: { providerJobId: submittedJobId || null, flowProjectId: resolvedVideoFlowProjectId },
          },
        }
      }

      const timeoutMs = resolveFlowVideoPollTimeoutMs(matchedModel.id, this.deps.maxPollTimeoutMs)
      submittedSuccessfully = true
      return {
        ok: true,
        context: {
          requestId: input.requestId,
          jobId: asyncJob.jobId,
          submittedJobId,
          submittedAt: submittedAtIso,
          timeoutMs,
          isLowerPriority: isLowerPriorityVideoModel(matchedModel.id),
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          runId: input.runId,
          sceneNumber: input.sceneNumber,
          sceneId: input.sceneId,
          prompt: effectiveVeoPrompt,
          projectRootDir,
          matchedModelId: matchedModel.id,
          duration,
          chosenDownloadQuality,
          baseQuotedCredits,
          estimatedUpscaleCredits,
          totalQuotedCredits,
          creditsBefore,
          expectedFreeOnly,
          sourceOrigins,
          autoApproveVideoOnComplete: Boolean(input.autoApproveVideoOnComplete),
          flowProjectId: resolvedVideoFlowProjectId,
          flowProjectUrl: buildFlowProjectUrl(resolvedVideoFlowProjectId),
          startFrameFileName,
        },
      }
    } finally {
      if (!submittedSuccessfully) {
        await provider.ensureSafeAcceptUploadRightsFalse().catch(() => undefined)
      }
      lease?.release()
      lease = null
    }
  }

  /**
   * Etapa 2 independente (Fila de Download e Validação de Vídeos Veo):
   * baixa o MP4 concluído sem segurar lease de sessão, valida via `ffprobe`,
   * salva `broll_video` no SQLite e consolida o ledger de custo.
   */
  async completeBrollVideoDownload(
    ctx: SubmittedBrollVideoJobContext,
    finalJob: FlowProviderJobResult,
  ): Promise<ToolResultEnvelope> {
    const provider = this.getProvider()
    const jobManager = this.deps.asyncJobManager ?? defaultAiStudioAsyncJobManager
    try {
      if (finalJob.status !== 'completed' || !finalJob.assets || finalJob.assets.length === 0) {
        const errText = finalJob.errorMessage || `Vídeo ${finalJob.status}`
        const rawProvCode = (finalJob.errorCode ?? '').trim().toLowerCase()
        const cls = classifyFlowError({
          providerErrorCode: finalJob.errorCode,
          message: errText,
        })
        const isTimeoutOrUncertain =
          finalJob.status !== 'failed' ||
          rawProvCode === 'generation_timeout' ||
          isFlowTimeoutOrPostSubmitUncertainError(finalJob.errorCode, errText) ||
          cls.requiresReconciliation
        let code = isTimeoutOrUncertain ? 'FLOW_VIDEO_POLL_TIMEOUT' : 'FLOW_VIDEO_GENERATION_FAILED'
        let envelopeStatus: ToolResultEnvelope['status'] = isTimeoutOrUncertain
          ? 'retryable_error'
          : 'fatal_error'

        if (!isTimeoutOrUncertain) {
          if (rawProvCode === 'rate_limited' || cls.category === 'rate_limit') {
            code = 'FLOW_RATE_LIMITED'
            envelopeStatus = 'retryable_error'
          } else if (
            rawProvCode === 'insufficient_credits' ||
            rawProvCode === 'insufficient_balance' ||
            /insufficient credits|not enough credits|out of credits|saldo insuficiente|sem cr[eé]ditos/i.test(
              errText,
            )
          ) {
            code = 'FLOW_INSUFFICIENT_CREDITS'
            envelopeStatus = 'fatal_error'
            invalidateFlowPreflightForError(code, finalJob.errorCode, errText)
          } else if (
            rawProvCode === 'plan_benefit_exhausted' ||
            /plan benefit exhausted|benefit exhausted|benef[ií]cio do plano esgotado/i.test(errText)
          ) {
            code = 'FLOW_PLAN_BENEFIT_EXHAUSTED'
            envelopeStatus = 'fatal_error'
            invalidateFlowPreflightForError(code, finalJob.errorCode, errText)
          } else if (rawProvCode === 'credits_over_job_limit') {
            code = 'CREDITS_OVER_JOB_LIMIT'
            envelopeStatus = 'fatal_error'
            invalidateFlowPreflightCache('error:CREDITS_OVER_JOB_LIMIT')
          } else if (
            (rawProvCode === 'option_not_available' || cls.category === 'model_unavailable') &&
            !isTransientFlowUiControlOptionError(errText)
          ) {
            code = 'FLOW_VIDEO_MODEL_UNAVAILABLE'
            envelopeStatus = 'fatal_error'
            invalidateFlowPreflightForError(code, finalJob.errorCode, errText)
          } else if (isTransientFlowUiControlOptionError(errText)) {
            code = 'FLOW_VIDEO_GENERATION_FAILED'
            envelopeStatus = 'retryable_error'
          } else if (rawProvCode === 'signed_out' || cls.category === 'auth_error') {
            code = 'FLOW_SESSION_NOT_AUTHENTICATED'
            envelopeStatus = 'auth_expired'
            invalidateFlowPreflightForError(code, finalJob.errorCode, errText)
          } else if (
            /^internal\s+error$/i.test(errText.trim()) ||
            cls.category === 'provider_transient' ||
            /internal\s+error/i.test(errText)
          ) {
            envelopeStatus = 'retryable_error'
          } else {
            invalidateFlowPreflightForError(code, finalJob.errorCode, errText)
          }
        }
        const statusNext = isTimeoutOrUncertain ? 'uncertain_needs_reconciliation' : 'released'
        await withSerializedDbMutation(
          () => {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: ctx.requestId,
              status: statusNext,
              actualCredits: statusNext === 'released' ? 0 : null,
              generatedVideosCount: statusNext === 'released' ? 0 : 1,
              errorCode: code,
              metadataPatch: {
                providerErrorCode: finalJob.errorCode ?? null,
                providerErrorMessage: errText,
              },
            })
          },
          { flush: statusNext === 'uncertain_needs_reconciliation' ? 'immediate' : true },
        )
        await jobManager.failJob({
          jobId: ctx.jobId,
          errorCode: code,
          errorMessage: errText,
          providerJobId: ctx.submittedJobId,
        })
        return {
          status: envelopeStatus,
          requestId: ctx.requestId,
          jobId: ctx.jobId,
          error: {
            code,
            message: finalJob.errorMessage || `Geração de vídeo ${ctx.sceneId} não concluída.`,
          },
        }
      }

      // Isolamento entre produções: nunca importa vídeo de outro projeto Flow!
      const reportedFlowProjectId =
        finalJob.flowProjectId?.trim() || finalJob.resolvedFlowProjectId?.trim() || null
      if (
        ctx.flowProjectId &&
        reportedFlowProjectId &&
        reportedFlowProjectId.toLowerCase() !== ctx.flowProjectId.toLowerCase()
      ) {
        const mismatchMsg = `Isolamento entre produções violado no B-roll ${ctx.sceneId}: esperado projeto Flow "${ctx.flowProjectId}", mas job "${ctx.submittedJobId}" reportou "${reportedFlowProjectId}". Vídeo rejeitado sem importação.`
        logger.error('ai_studio.broll_video.project_mismatch', {
          runId: ctx.runId,
          projectId: ctx.projectId,
          sceneId: ctx.sceneId,
          requestId: ctx.requestId,
          submittedJobId: ctx.submittedJobId,
          expectedFlowProjectId: ctx.flowProjectId,
          reportedFlowProjectId,
        })
        const billed = typeof finalJob.creditsUsed === 'number' && finalJob.creditsUsed > 0 ? finalJob.creditsUsed : 0
        await withSerializedDbMutation(
          () => {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: ctx.requestId,
              status: billed > 0 ? 'committed' : 'released',
              actualCredits: billed,
              generatedVideosCount: 0,
              providerJobId: ctx.submittedJobId,
              errorCode: 'FLOW_PROJECT_MISMATCH',
              metadataPatch: {
                expectedFlowProjectId: ctx.flowProjectId,
                reportedFlowProjectId,
              },
            })
          },
          { flush: 'immediate' },
        )
        await jobManager.failJob({
          jobId: ctx.jobId,
          errorCode: 'FLOW_PROJECT_MISMATCH',
          errorMessage: mismatchMsg,
          providerJobId: ctx.submittedJobId,
        })
        return {
          status: 'fatal_error',
          requestId: ctx.requestId,
          jobId: ctx.jobId,
          error: { code: 'FLOW_PROJECT_MISMATCH', message: mismatchMsg },
          data: {
            expectedFlowProjectId: ctx.flowProjectId,
            reportedFlowProjectId,
          },
        }
      }

      await jobManager.recordCheckpoint({
        jobId: ctx.jobId,
        status: 'downloading',
        progressPercent: 82,
        stageLabel: `Baixando MP4 Veo ${ctx.sceneId}`,
        checkpoint: 'downloading_video',
        providerJobId: ctx.submittedJobId,
      })

      const existing = aiStudioRepository
        .listSceneAssetsByRun(ctx.runId, ctx.ownerUserId)
        .filter((a) => a.sceneNumber === ctx.sceneNumber && a.assetRole === 'broll_video')
      const nextVersion = existing.reduce((m, a) => Math.max(m, a.version), 0) + 1
      const relPath = path.join('07_Videos', `${ctx.sceneId}_broll_v${nextVersion}.mp4`)
      const absPath = resolveSafeProjectPath(ctx.projectRootDir, relPath)
      const firstVideoAssetRef = finalJob.assets[0]!
      const remoteMediaId =
        (typeof firstVideoAssetRef.metadata?.mediaId === 'string' && firstVideoAssetRef.metadata.mediaId.trim()) ||
        (firstVideoAssetRef.id && !firstVideoAssetRef.id.includes(':') ? firstVideoAssetRef.id.trim() : null)

      // BUG-P13-02: impede importar silenciosamente um `remoteMediaId` já reivindicado por OUTRA cena no mesmo run.
      if (remoteMediaId) {
        const alreadyClaimedByOtherScene = aiStudioRepository
          .listSceneAssetsByRun(ctx.runId, ctx.ownerUserId)
          .find((a) => {
            if (a.assetRole !== 'broll_video' || a.sceneNumber === ctx.sceneNumber) return false
            const qcObj =
              a.qcReport && typeof a.qcReport === 'object'
                ? (a.qcReport as Record<string, unknown>)
                : null
            const assetMediaId =
              (typeof qcObj?.remoteMediaId === 'string' && qcObj.remoteMediaId.trim()) || ''
            return assetMediaId !== '' && assetMediaId === remoteMediaId
          })
        const claimedInOtherLedger = !alreadyClaimedByOtherScene
          ? aiStudioRepository.listCostLedgerByRun(ctx.runId).find((entry) => {
              if (entry.requestId === ctx.requestId || entry.toolName !== 'flow_generate_broll') return false
              if (entry.status !== 'committed') return false
              if (entry.sceneNumber === ctx.sceneNumber) return false
              const meta = (entry.metadata ?? {}) as Record<string, unknown>
              const metaMid = typeof meta.remoteMediaId === 'string' ? meta.remoteMediaId.trim() : ''
              return metaMid !== '' && metaMid === remoteMediaId
            })
          : null
        if (alreadyClaimedByOtherScene || claimedInOtherLedger) {
          const dupMsg = `BUG-P13-02 guard: mídia remota "${remoteMediaId}" retornada pelo job "${ctx.submittedJobId}" para a cena ${ctx.sceneId} já pertence a outra cena do mesmo run (cena #${alreadyClaimedByOtherScene?.sceneNumber ?? claimedInOtherLedger?.sceneNumber}). Download bloqueado para reconciliação segura.`
          logger.warn('ai_studio.broll_video.duplicate_remote_media_blocked', {
            runId: ctx.runId,
            sceneId: ctx.sceneId,
            sceneNumber: ctx.sceneNumber,
            requestId: ctx.requestId,
            submittedJobId: ctx.submittedJobId,
            remoteMediaId,
            conflictingSceneNumber: alreadyClaimedByOtherScene?.sceneNumber ?? claimedInOtherLedger?.sceneNumber ?? null,
          })
          await withSerializedDbMutation(
            () => {
              aiStudioRepository.updateCostLedgerEntryStatus({
                requestId: ctx.requestId,
                status: 'uncertain_needs_reconciliation',
                providerJobId: ctx.submittedJobId,
                errorCode: 'FLOW_DUPLICATE_REMOTE_MEDIA_ID',
                metadataPatch: {
                  recoverableDownload: true,
                  duplicateRemoteMediaId: remoteMediaId,
                  ...(ctx.flowProjectId ? { flowProjectId: ctx.flowProjectId } : {}),
                },
              })
            },
            { flush: 'immediate' },
          )
          await jobManager.failJob({
            jobId: ctx.jobId,
            errorCode: 'FLOW_DUPLICATE_REMOTE_MEDIA_ID',
            errorMessage: dupMsg,
            recoverable: true,
            providerJobId: ctx.submittedJobId,
          })
          return {
            status: 'retryable_error',
            requestId: ctx.requestId,
            jobId: ctx.jobId,
            error: { code: 'FLOW_DUPLICATE_REMOTE_MEDIA_ID', message: dupMsg },
            data: { remoteMediaId },
          }
        }
      }

      let downloaded: { filePath: string; mimeType: string; fileSize?: number }
      let buf: Buffer
      const brollDownloadStartedAtMs = Date.now()
      const brollDownloadStartedAtIso = new Date(brollDownloadStartedAtMs).toISOString()
      const brollFlowCompletedAtIso = finalJob.finishedAt ?? undefined
      const brollFlowCompletedMs = brollFlowCompletedAtIso ? Date.parse(brollFlowCompletedAtIso) : NaN
      let brollDownloadFinishedAtMs = brollDownloadStartedAtMs
      try {
        downloaded = await provider.downloadAsset(firstVideoAssetRef, absPath)
        brollDownloadFinishedAtMs = Date.now()
        buf = fs.readFileSync(downloaded.filePath)
      } catch (downloadErr) {
        const dlMsg = downloadErr instanceof Error ? downloadErr.message : String(downloadErr)
        await withSerializedDbMutation(
          () => {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: ctx.requestId,
              status: 'uncertain_needs_reconciliation',
              providerJobId: ctx.submittedJobId,
              errorCode: 'FLOW_DOWNLOAD_FAILED',
              metadataPatch: {
                recoverableDownload: true,
                downloadFailedAt: new Date().toISOString(),
                downloadError: dlMsg,
                ...(ctx.flowProjectId ? { flowProjectId: ctx.flowProjectId } : {}),
                ...(remoteMediaId ? { remoteMediaId, remoteMediaIds: [remoteMediaId] } : {}),
              },
            })
          },
          { flush: 'immediate' },
        )
        await jobManager.failJob({
          jobId: ctx.jobId,
          errorCode: 'FLOW_DOWNLOAD_FAILED',
          errorMessage: dlMsg,
          recoverable: true,
          providerJobId: ctx.submittedJobId,
        })
        return {
          status: 'retryable_error',
          requestId: ctx.requestId,
          jobId: ctx.jobId,
          error: { code: 'FLOW_DOWNLOAD_FAILED', message: dlMsg },
        }
      }

      const sha256 = sha256Buffer(buf)
      const probe = await probeVideo(downloaded.filePath).catch(() => null)
      const jobReportedCredits =
        typeof finalJob.creditsUsed === 'number' && Number.isFinite(finalJob.creditsUsed)
          ? finalJob.creditsUsed
          : null
      const confirmedProviderCredits = jobReportedCredits
      const estimatedCatalogCredits =
        confirmedProviderCredits == null && ctx.totalQuotedCredits != null
          ? ctx.totalQuotedCredits
          : null
      const creditAttribution: 'confirmed_provider' | 'estimated_catalog' | 'unknown' =
        confirmedProviderCredits != null
          ? 'confirmed_provider'
          : estimatedCatalogCredits != null
            ? 'estimated_catalog'
            : 'unknown'
      const actualCredits = confirmedProviderCredits ?? estimatedCatalogCredits ?? 0
      const creditsAfter =
        jobReportedCredits == null
          ? ((await provider.getCredits(false).catch(() => null))?.flowBalance?.credits ?? null)
          : typeof firstVideoAssetRef.metadata?.flowBalanceAfter === 'number'
            ? (firstVideoAssetRef.metadata.flowBalanceAfter as number)
            : null
      const balanceDelta =
        ctx.creditsBefore != null && creditsAfter != null
          ? Math.max(0, ctx.creditsBefore - creditsAfter)
          : null
      const unattributedBalanceDelta =
        balanceDelta != null ? Number(Math.max(0, balanceDelta - actualCredits).toFixed(4)) : 0

      const persistStartedAtMs = Date.now()
      const savedAsset = await withSerializedDbMutation(() => {
        aiStudioRepository.updateCostLedgerEntryStatus({
          requestId: ctx.requestId,
          status: 'committed',
          actualCredits,
          actualUsd: 0,
          generatedVideosCount: 1,
          providerJobId: ctx.submittedJobId,
          metadataPatch: {
            flowBalanceBefore: ctx.creditsBefore,
            flowBalanceAfter: creditsAfter,
            balanceDelta,
            unattributedBalanceDelta,
            creditAttribution,
            confirmedProviderCredits,
            estimatedCatalogCredits,
            sha256,
            probe,
            downloadQuality: ctx.chosenDownloadQuality,
            baseQuotedCredits: ctx.baseQuotedCredits,
            estimatedUpscaleCredits: ctx.estimatedUpscaleCredits,
            ...(ctx.flowProjectId ? { flowProjectId: ctx.flowProjectId } : {}),
            ...(ctx.flowProjectUrl ? { flowProjectUrl: ctx.flowProjectUrl } : {}),
            ...(remoteMediaId ? { remoteMediaId } : {}),
            reconciliationState: 'completed',
          },
        })
        return aiStudioRepository.saveSceneAsset({
          ownerUserId: ctx.ownerUserId,
          projectId: ctx.projectId,
          runId: ctx.runId,
          sceneNumber: ctx.sceneNumber,
          sceneId: ctx.sceneId,
          assetRole: 'broll_video',
          version: nextVersion,
          localPath: downloaded.filePath,
          relativePath: toProjectRelativePath(ctx.projectRootDir, downloaded.filePath),
          sha256,
          fileSize: buf.length,
          mimeType: downloaded.mimeType || 'video/mp4',
          width: probe?.width ?? null,
          height: probe?.height ?? null,
          durationSec: probe?.duration ?? ctx.duration,
          fps: probe?.fps ?? null,
          provider: 'google_flow_veo',
          modelUsed: ctx.matchedModelId,
          externalJobId: ctx.submittedJobId,
          promptUsed: ctx.prompt,
          creditsUsed: actualCredits,
          usdUsed: 0,
          sourceOrigins: ctx.sourceOrigins,
          qcReport: {
            technicalProbe: probe,
            audioWillBeMutedInTimeline: true,
            downloadQuality: ctx.chosenDownloadQuality,
            estimatedUpscaleCredits: ctx.estimatedUpscaleCredits,
            ...(remoteMediaId ? { remoteMediaId } : {}),
            ...(ctx.flowProjectId ? { flowProjectId: ctx.flowProjectId } : {}),
          },
          approvalStatus: ctx.autoApproveVideoOnComplete ? 'approved' : 'pending',
          pilotQcAccepted: Boolean(ctx.autoApproveVideoOnComplete),
          lockedByHuman: false,
        })
      })
      const brollPersistedAtMs = Date.now()
      const brollDownloadMs = Math.max(0, brollDownloadFinishedAtMs - brollDownloadStartedAtMs)
      const brollPersistMs = Math.max(0, brollPersistedAtMs - persistStartedAtMs)
      const brollFlowToAtlasMs = Number.isFinite(brollFlowCompletedMs)
        ? Math.max(0, brollPersistedAtMs - brollFlowCompletedMs)
        : Math.max(0, brollPersistedAtMs - brollDownloadStartedAtMs)
      sharedFlowStageTimings.patchLatest(ctx.runId, 'broll_video', ctx.sceneId, {
        downloadMs: brollDownloadMs,
        persistMs: brollPersistMs,
        flowToAtlasVisibleMs: brollFlowToAtlasMs,
        reconciliationDecision: 'generated_new',
        timestamps: {
          submittedAt: ctx.submittedAt,
          ...(brollFlowCompletedAtIso ? { flowCompletedAt: brollFlowCompletedAtIso } : {}),
          downloadStartedAt: brollDownloadStartedAtIso,
          downloadFinishedAt: new Date(brollDownloadFinishedAtMs).toISOString(),
          dbPersistedAt: new Date(brollPersistedAtMs).toISOString(),
        },
      })
      logger.info('ai_studio.flow_pipeline.stage_timings', {
        runId: ctx.runId,
        targetKind: 'broll_video',
        targetId: ctx.sceneId,
        externalJobId: ctx.submittedJobId,
        downloadMs: brollDownloadMs,
        persistMs: brollPersistMs,
        flowToAtlasVisibleMs: brollFlowToAtlasMs,
      })

      writeAtomicJsonArtifact(
        ctx.projectRootDir,
        '10_Controle',
        `broll-${ctx.sceneId}-v${nextVersion}-meta.json`,
        {
          asset: savedAsset,
          probe,
          downloadQuality: ctx.chosenDownloadQuality,
          baseQuotedCredits: ctx.baseQuotedCredits,
          estimatedUpscaleCredits: ctx.estimatedUpscaleCredits,
          flowBalanceBefore: ctx.creditsBefore,
          flowBalanceAfter: creditsAfter,
        },
      )

      await jobManager.completeJob({
        jobId: ctx.jobId,
        providerJobId: ctx.submittedJobId,
        result: {
          assetId: savedAsset.id,
          localPath: savedAsset.localPath,
          sha256,
          durationSec: savedAsset.durationSec,
          downloadQuality: ctx.chosenDownloadQuality,
          actualCredits,
        },
      })

      return {
        status: 'ok',
        requestId: ctx.requestId,
        jobId: ctx.jobId,
        cost: { estimatedCredits: ctx.totalQuotedCredits ?? 0, confirmedCredits: actualCredits, mock: false },
        data: {
          asset: savedAsset,
          probe,
          downloadQuality: ctx.chosenDownloadQuality,
          baseQuotedCredits: ctx.baseQuotedCredits,
          estimatedUpscaleCredits: ctx.estimatedUpscaleCredits,
          flowBalanceBefore: ctx.creditsBefore,
          flowBalanceAfter: creditsAfter,
        },
      }
    } finally {
      await provider.ensureSafeAcceptUploadRightsFalse().catch(() => undefined)
    }
  }

  /**
   * Recupera e baixa um vídeo B-roll cujo job remoto no FlowPilot concluiu após timeout incerto ou reinício
   * (ex.: B02 em Veo Lower Priority), consolidando o ledger `uncertain_needs_reconciliation` -> `committed` sem duplicação!
   */
  async completeRecoveredBrollVideoDownload(input: {
    ownerUserId: string
    projectId: string
    runId: string
    sceneNumber: number
    sceneId: string
    ledgerEntry: AiStudioCostLedgerEntry
    remoteJob: FlowProviderJobResult
    recoveredRemoteMediaId?: string | null
    flowProjectId?: string | null
    autoApproveVideoOnComplete?: boolean
    jobId?: string | null
  }): Promise<{ asset: AiStudioSceneAssetRecord; actualCredits: number; remoteMediaId: string | null }> {
    const provider = this.getProvider()
    const project = this.resolveFlowTargetProject(input.projectId)
    const projectRootDir = project?.projectFolderPath
      ? path.resolve(project.projectFolderPath)
      : path.join(process.cwd(), 'workspace', 'projects', input.projectId)

    const existing = aiStudioRepository
      .listSceneAssetsByRun(input.runId, input.ownerUserId)
      .filter((a) => a.sceneNumber === input.sceneNumber && a.assetRole === 'broll_video')
    const nextVersion = existing.reduce((m, a) => Math.max(m, a.version), 0) + 1
    const relPath = path.join('07_Videos', `${input.sceneId}_broll_v${nextVersion}.mp4`)
    const absPath = resolveSafeProjectPath(projectRootDir, relPath)
    const meta = (input.ledgerEntry.metadata ?? {}) as Record<string, unknown>
    const downloadQualityRaw = typeof meta.downloadQuality === 'string' ? meta.downloadQuality : 'original'
    const downloadQuality: FlowVideoDownloadQuality =
      downloadQualityRaw === '1080p' || downloadQualityRaw === '4k' ? downloadQualityRaw : 'original'
    const firstAssetRef = input.remoteJob.assets?.[0] ?? null
    const resolvedFlowProjectId =
      input.flowProjectId?.trim() ||
      (typeof meta.flowProjectId === 'string' && meta.flowProjectId.trim()) ||
      input.remoteJob.flowProjectId?.trim() ||
      null
    const recoveredMediaId =
      input.recoveredRemoteMediaId?.trim() ||
      (typeof firstAssetRef?.metadata?.mediaId === 'string' && firstAssetRef.metadata.mediaId.trim()) ||
      (firstAssetRef?.id && !firstAssetRef.id.includes(':') ? firstAssetRef.id.trim() : null)
    const downloadFromFlowProject = Boolean(
      input.recoveredRemoteMediaId?.trim() &&
      firstAssetRef?.metadata?.recoveredFromGoogleFlowProject === true &&
      typeof provider.downloadExistingMedia === 'function',
    )

    const downloaded = downloadFromFlowProject
      ? await provider.downloadExistingMedia!(
        input.recoveredRemoteMediaId!.trim(),
        resolvedFlowProjectId ?? undefined,
        absPath,
        downloadQuality,
      )
      : await provider.downloadAsset(firstAssetRef!, absPath)
    const buf = fs.readFileSync(downloaded.filePath)
    const integrity = validateDownloadedMediaBuffer(buf, downloaded.mimeType, 'video')
    if (!integrity.valid) {
      throw new Error(
        `Falha de integridade no vídeo B-roll recuperado ${input.sceneId}: ${integrity.reason ?? 'assinatura inválida'}`,
      )
    }
    const sha256 = sha256Buffer(buf)
    const probe = await probeVideo(downloaded.filePath).catch(() => null)
    const actualCredits =
      typeof input.remoteJob.creditsUsed === 'number'
        ? input.remoteJob.creditsUsed
        : input.ledgerEntry.reservedCredits
    const modelUsed =
      input.remoteJob.modelUsed?.trim() ||
      (typeof meta.model === 'string' && meta.model.trim()
        ? meta.model.trim()
        : 'Veo 3.1 - Lite [Lower Priority]')
    const durationFallback = typeof meta.duration === 'number' ? meta.duration : 6
    const sceneRow = aiStudioRepository
      .listStoryboardScenes(input.runId, input.ownerUserId)
      .find((s) => s.sceneNumber === input.sceneNumber)
    const promptUsed = sceneRow?.veoPrompt?.trim() || sceneRow?.flowPrompt?.trim() || ''

    const savedAsset = await withSerializedDbMutation(() => {
      aiStudioRepository.updateCostLedgerEntryStatus({
        requestId: input.ledgerEntry.requestId,
        status: 'committed',
        actualCredits,
        actualUsd: 0,
        generatedVideosCount: 1,
        providerJobId: input.remoteJob.externalJobId,
        metadataPatch: {
          recoveredByWatchdogAt: new Date().toISOString(),
          reconciliationState: 'completed',
          ...(resolvedFlowProjectId ? { flowProjectId: resolvedFlowProjectId } : {}),
          ...(recoveredMediaId ? { remoteMediaId: recoveredMediaId } : {}),
          recoveredFromGoogleFlowProject: downloadFromFlowProject,
          sha256,
          probe,
          downloadQuality,
        },
      })
      return aiStudioRepository.saveSceneAsset({
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        runId: input.runId,
        sceneNumber: input.sceneNumber,
        sceneId: input.sceneId,
        assetRole: 'broll_video',
        version: nextVersion,
        localPath: downloaded.filePath,
        relativePath: toProjectRelativePath(projectRootDir, downloaded.filePath),
        sha256,
        fileSize: buf.length,
        mimeType: integrity.mimeType || downloaded.mimeType || 'video/mp4',
        width: probe?.width ?? null,
        height: probe?.height ?? null,
        durationSec: probe?.duration ?? durationFallback,
        fps: probe?.fps ?? null,
        provider: 'google_flow_veo',
        modelUsed,
        externalJobId: input.remoteJob.externalJobId,
        promptUsed,
        creditsUsed: actualCredits,
        usdUsed: 0,
        sourceOrigins: recoveredMediaId
          ? [
            {
              role: 'google_flow_recovered_media',
              remoteMediaId: recoveredMediaId,
              flowProjectId: resolvedFlowProjectId,
              providerJobId: input.remoteJob.externalJobId,
            },
          ]
          : [],
        qcReport: {
          technicalProbe: probe,
          audioWillBeMutedInTimeline: true,
          downloadQuality,
          recoveredByWatchdog: true,
          recoveredFromGoogleFlowProject: downloadFromFlowProject,
          ...(recoveredMediaId ? { remoteMediaId: recoveredMediaId } : {}),
          ...(resolvedFlowProjectId ? { flowProjectId: resolvedFlowProjectId } : {}),
        },
        approvalStatus: input.autoApproveVideoOnComplete ? 'approved' : 'pending',
        pilotQcAccepted: Boolean(input.autoApproveVideoOnComplete),
        lockedByHuman: false,
      })
    })

    writeAtomicJsonArtifact(
      projectRootDir,
      '10_Controle',
      `broll-${input.sceneId}-v${nextVersion}-meta.json`,
      {
        asset: savedAsset,
        probe,
        downloadQuality,
        recoveredByWatchdog: true,
        recoveredFromGoogleFlowProject: downloadFromFlowProject,
        remoteMediaId: recoveredMediaId,
        flowProjectId: resolvedFlowProjectId,
        providerJobId: input.remoteJob.externalJobId,
      },
    )

    if (input.jobId) {
      await (this.deps.asyncJobManager ?? defaultAiStudioAsyncJobManager)
        .completeJob({
          jobId: input.jobId,
          providerJobId: input.remoteJob.externalJobId,
          result: {
            assetId: savedAsset.id,
            localPath: savedAsset.localPath,
            sha256,
            durationSec: savedAsset.durationSec,
            downloadQuality,
            actualCredits,
            remoteMediaId: recoveredMediaId,
            flowProjectId: resolvedFlowProjectId,
            recoveredByWatchdog: true,
            recoveredFromGoogleFlowProject: downloadFromFlowProject,
          },
        })
        .catch(() => undefined)
    }

    return { asset: savedAsset, actualCredits, remoteMediaId: recoveredMediaId }
  }

  async generateBrollVideo(input: GenerateBrollVideoInput): Promise<ToolResultEnvelope> {
    const submitted = await this.submitBrollVideoAsync(input)
    if (!submitted.ok) {
      return submitted.envelope
    }
    const ctx = submitted.context
    const provider = this.getProvider()
    const pollMs = this.deps.pollIntervalMs ?? 1_500
    // O prazo só corre enquanto o job está de fato executando: enquanto aguarda na fila serial do FlowPilot
    // (atrás de jobs de outra produção/perfil), o prazo é renovado, limitado por um teto absoluto.
    const hardDeadline = Number.isFinite(FLOWPILOT_QUEUED_HARD_CAP_MS)
      ? Date.now() + FLOWPILOT_QUEUED_HARD_CAP_MS
      : Number.POSITIVE_INFINITY
    let deadline =
      ctx.timeoutMs > 0 && Number.isFinite(ctx.timeoutMs)
        ? Date.now() + ctx.timeoutMs
        : Number.POSITIVE_INFINITY
    let finalJob: FlowProviderJobResult = { externalJobId: ctx.submittedJobId, status: 'queued' }
    let consecutivePollErrors = 0
    const maxConsecutivePollErrors = 8
    const pollRetryBaseMs = Math.min(1_000, Math.max(10, pollMs))
    const pollRetryMaxMs = pollMs <= 50 ? 200 : 15_000

    while (Date.now() < Math.min(deadline, hardDeadline)) {
      try {
        finalJob = await provider.getJob(ctx.submittedJobId)
        consecutivePollErrors = 0
      } catch (pollErr) {
        const msg = pollErr instanceof Error ? pollErr.message : String(pollErr ?? '')
        const status = pollErr instanceof FlowPilotHttpError ? pollErr.status : null
        if (status === 404 || status === 401 || status === 403) {
          throw pollErr
        }
        consecutivePollErrors += 1
        logger.warn('ai_studio.flow_broll_video.transient_poll_error', {
          runId: ctx.runId,
          sceneId: ctx.sceneId,
          externalJobId: ctx.submittedJobId,
          consecutivePollErrors,
          error: msg,
        })
        if (consecutivePollErrors >= maxConsecutivePollErrors) {
          throw pollErr
        }
        const waitMs = Math.min(pollRetryMaxMs, Math.round(pollRetryBaseMs * Math.pow(1.8, consecutivePollErrors - 1)))
        await new Promise((r) => setTimeout(r, waitMs))
        continue
      }
      if (
        finalJob.status === 'completed' ||
        finalJob.status === 'failed' ||
        finalJob.status === 'cancelled'
      ) {
        break
      }
      if (finalJob.status === 'queued' && Number.isFinite(deadline)) {
        deadline = Math.max(deadline, Date.now() + ctx.timeoutMs)
      }
      const isFlowDownloading =
        finalJob.providerRawStatus === 'downloading' ||
        finalJob.stageLabel === 'Baixando mídia do Flow'
      await new Promise((r) => setTimeout(r, isFlowDownloading ? Math.min(pollMs, 500) : pollMs))
    }
    return this.completeBrollVideoDownload(ctx, finalJob)
  }

  /**
   * Upgrade não-bloqueante em segundo plano de um frame já salvo/aprovado para a maior resolução
   * gratuita oferecida pela conta no Google Flow (4K → 2K/1080p → original).
   *
   * Garantias:
   * - Nunca atrasa a exibição inicial do frame no Atlas nem segura vaga de geração;
   * - Só substitui o arquivo em disco se a nova mídia for decodificável e ESTRITAMENTE maior em resolução;
   * - Em qualquer falha ou indisponibilidade de 4K na conta, preserva intacto o frame original aprovado.
   */
  async upgradeApprovedSceneFrameTo4k(input: {
    ownerUserId: string
    projectId: string
    runId: string
    assetId: string
    sceneId: string
    remoteMediaId: string
    flowProjectId: string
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
    const current = aiStudioRepository.getSceneAsset(input.assetId)
    if (!current || !current.localPath) {
      return { upgraded: false, reason: 'asset_not_found' }
    }
    const currentMaxDim = Math.max(current.width ?? 0, current.height ?? 0)
    if (currentMaxDim >= 3000) {
      return { upgraded: false, reason: 'already_4k' }
    }
    const provider = this.getProvider()
    if (typeof provider.downloadExistingMedia !== 'function') {
      return { upgraded: false, reason: 'download_existing_media_unsupported' }
    }
    if (this.inFlight4kAssetIds.has(input.assetId)) {
      return { upgraded: false, reason: 'upgrade_already_in_progress' }
    }
    this.inFlight4kAssetIds.add(input.assetId)
    try {
      const maxAttempts = Math.max(1, Math.min(4, Math.floor(input.maxAttempts ?? (process.env.VITEST === 'true' ? 1 : 3))))
      let lastReason = 'upgrade_error'
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-frame-4k-'))
        const tmpDest = path.join(tmpDir, `${input.sceneId}-4k-${crypto.randomUUID().slice(0, 8)}.png`)
        let downloadedPath: string | null = null
        try {
          // upscale=undefined instrui o FlowPilot (tierPatterns) a escolher 4K primeiro, depois 2K, sem jamais clicar "Upgrade" pago.
          const dl = await provider.downloadExistingMedia(cleanMediaId, cleanProjectId, tmpDest, undefined)
          downloadedPath = dl?.filePath && fs.existsSync(dl.filePath) ? dl.filePath : null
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
            !dims ||
            dims.width == null ||
            dims.height == null ||
            (dims.width <= (current.width ?? 0) && dims.height <= (current.height ?? 0))
          ) {
            return { upgraded: false, reason: 'not_higher_resolution' }
          }
          const nextWidth = dims.width
          const nextHeight = dims.height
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
          const curParsed = path.parse(current.localPath)
          const finalPath = path.join(curParsed.dir, `${curParsed.name}${extFromMime}`)
          const stagingPath = `${finalPath}.upgrade-${crypto.randomUUID().slice(0, 6)}.tmp`
          fs.copyFileSync(downloadedPath, stagingPath)
          try {
            fs.renameSync(stagingPath, finalPath)
          } catch {
            fs.copyFileSync(stagingPath, finalPath)
            await fs.promises.unlink(stagingPath).catch(() => undefined)
          }
          const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
          const project = projectRepository.get(input.projectId)
          const projectRootDir = project?.projectFolderPath?.trim() || null
          const relativePath = projectRootDir
            ? toProjectRelativePath(projectRootDir, finalPath)
            : current.relativePath
          await withSerializedDbMutation(() => {
            aiStudioRepository.updateSceneAssetMediaFile({
              assetId: current.id,
              localPath: finalPath,
              relativePath,
              sha256,
              fileSize: buf.length,
              mimeType: dl.mimeType || (extFromMime === '.jpg' ? 'image/jpeg' : extFromMime === '.webp' ? 'image/webp' : 'image/png'),
              width: nextWidth,
              height: nextHeight,
            })
          })
          if (finalPath !== current.localPath && fs.existsSync(current.localPath)) {
            await fs.promises.unlink(current.localPath).catch(() => undefined)
          }
          logger.info('ai_studio.scene_frame.upgraded_to_high_res', {
            runId: input.runId,
            sceneId: input.sceneId,
            assetId: current.id,
            attempt,
            previousWidth: current.width,
            previousHeight: current.height,
            width: nextWidth,
            height: nextHeight,
            localPath: finalPath,
          })
          return {
            upgraded: true,
            reason: nextWidth >= 3000 || nextHeight >= 2000 ? 'upgraded_4k' : 'upgraded_high_res',
            width: nextWidth,
            height: nextHeight,
            localPath: finalPath,
          }
        } catch (err) {
          lastReason = 'upgrade_error'
          logger.warn('ai_studio.scene_frame.background_4k_upgrade_skipped', {
            runId: input.runId,
            sceneId: input.sceneId,
            assetId: input.assetId,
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
    } finally {
      this.inFlight4kAssetIds.delete(input.assetId)
    }
  }
}

export const defaultFlowSceneAndBrollService = new FlowSceneAndBrollService()
