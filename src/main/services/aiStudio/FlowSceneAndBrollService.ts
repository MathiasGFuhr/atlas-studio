import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { AiStudioApproval, AiStudioSceneAssetRecord } from '../../../shared/aiStudio/types'
import type { ToolResultEnvelope } from '../../../shared/aiStudio/contracts'
import {
  FLOW_VIDEO_DOWNLOAD_QUALITY_META,
  type FlowRefSnapshot,
  type FlowVideoDownloadQuality,
  type FlowVideoGenerationSettings,
} from '../../../shared/flowVideo'
import {
  checkSceneGenerationReadiness,
  type BoundSceneReferenceToken,
} from '../../../shared/aiStudio/visualDependencyEngine'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { acquireFlowSessionLease } from '../flow/flowSessionArbitrator'
import {
  DEFAULT_FLOWPILOT_HTTP_URL,
  FlowPilotHttpProvider,
  resolveFlowPilotToken,
} from '../flow/video/FlowPilotHttpProvider'
import {
  FlowPilotServiceManager,
  resolveNodeRuntimeWithCompatHook,
} from '../flow/video/FlowPilotServiceManager'
import {
  evaluateFlowPilotCompatibility,
  FLOWPILOT_COMPAT_HEADER_VALUE,
} from './flowPilotSelectorCompatHooks'
import { getDefaultFlowCompatStore } from './flowCompat/flowCompatDefaultStore'
import {
  AiStudioAsyncJobManager,
  defaultAiStudioAsyncJobManager,
} from './AiStudioAsyncJobManager'
import { withSerializedDbMutation } from './dbMutationSerializer'
import {
  resolveSafeProjectPath,
  toProjectRelativePath,
  writeAtomicJsonArtifact,
} from './projectWorkspaceLayout'
import {
  extractBinaryImageDimensions,
  prepareAuditedReferenceTransport,
  type ReferenceTransportConfig,
} from './referenceTransportOptimizer'
import { probeVideo } from '../media/ffmpegVideo'

export interface FlowSceneAndBrollDeps {
  provider?: FlowPilotHttpProvider
  serviceManager?: Pick<FlowPilotServiceManager, 'ensureStarted' | 'isHealthy' | 'stopService'>
  asyncJobManager?: AiStudioAsyncJobManager
  httpUrl?: string
  pollIntervalMs?: number
  maxPollTimeoutMs?: number
}

function sha256Buffer(buf: Buffer): string {
  return crypto.createHash('sha256').update(buf).digest('hex')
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
  }
}

export class FlowSceneAndBrollService {
  private readonly deps: FlowSceneAndBrollDeps

  constructor(deps: FlowSceneAndBrollDeps = {}) {
    this.deps = deps
  }

  private getHttpUrl(): string {
    return (this.deps.httpUrl ?? DEFAULT_FLOWPILOT_HTTP_URL).trim()
  }

  private getProvider(): FlowPilotHttpProvider {
    if (this.deps.provider) return this.deps.provider
    const httpUrl = this.getHttpUrl()
    return new FlowPilotHttpProvider(() => ({
      httpUrl,
      authToken: resolveFlowPilotToken().token,
      timeoutMs: 60_000,
    }))
  }

  private getServiceManager() {
    if (this.deps.serviceManager) return this.deps.serviceManager
    return new FlowPilotServiceManager({
      resolveNode: () => resolveNodeRuntimeWithCompatHook(),
    })
  }

  private async ensureCompatibleFlowPilot(
    provider: FlowPilotHttpProvider,
    verifyDomSelectors = true,
  ): Promise<{ ok: true; revision: string } | { ok: false; code: string; message: string }> {
    const compatStore = getDefaultFlowCompatStore()
    const expectedRevision = compatStore.getActiveRevision()
    const mgr = this.getServiceManager()
    const httpUrl = this.getHttpUrl()

    const healthy = await mgr.isHealthy(httpUrl)
    if (!healthy) {
      const startRes = await mgr.ensureStarted({ httpUrl })
      if (!startRes.started && !startRes.alreadyRunning) {
        return {
          ok: false,
          code: 'FLOWPILOT_START_FAILED',
          message: startRes.error || 'Não foi possível iniciar o FlowPilot com hook compatível.',
        }
      }
    }

    const health = await provider.getHealth()
    const selftest = verifyDomSelectors ? await provider.runSelftest() : null
    const compat = evaluateFlowPilotCompatibility({
      flowPilotVersion: health.version,
      compatHeaderValue: health.compatHeader ?? null,
      expectedRevision,
      compatDiagnostics: health.atlasCompat ?? null,
      selftestReport: selftest,
    })

    if (!compat.compatible) {
      return {
        ok: false,
        code: compat.errorCode ?? 'GOOGLE_FLOW_DOM_SELECTOR_INCOMPATIBLE',
        message: compat.message,
      }
    }
    return { ok: true, revision: health.compatHeader ?? FLOWPILOT_COMPAT_HEADER_VALUE }
  }

  async generateSceneInitialFrame(input: {
    requestId: string
    ownerUserId: string
    projectId: string
    runId: string
    approval: AiStudioApproval
    sceneNumber: number
    sceneId: string
    prompt: string
    pertinentRefIds: string[]
    includeCharacterSheet?: boolean
    imageModel?: string
    aspectRatio?: '16:9' | '9:16' | '1:1'
    flowProjectId?: string
    uploadRightsConsented?: boolean
    transportConfig?: ReferenceTransportConfig
    allowPilotQcDelegation?: boolean
    isolatedWorkspaceVerified?: boolean
    verifyDomSelectors?: boolean
  }): Promise<ToolResultEnvelope> {
    const project = projectRepository.get(input.projectId)
    if (!project) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
      }
    }

    const graphRecord = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)
    if (!graphRecord) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'VISUAL_DEPENDENCY_GRAPH_MISSING', message: 'Grafo visual não encontrado para esta execução.' },
      }
    }

    const pilotDelegationEnabled = Boolean(
      input.allowPilotQcDelegation &&
        input.approval.allowPilotQcDelegation &&
        input.isolatedWorkspaceVerified,
    )

    let boundRefs: BoundSceneReferenceToken[] = []
    if (graphRecord.graph.scenes[input.sceneId]) {
      const readiness = checkSceneGenerationReadiness(graphRecord.graph, {
        sceneId: input.sceneId,
        pertinentRefIds: input.pertinentRefIds,
        includeCharacterSheetWhenPertinent: input.includeCharacterSheet ?? true,
        fileExistsFn: (p) => fs.existsSync(p),
        pilotQcDelegation: {
          enabled: pilotDelegationEnabled,
          authorizationId: input.approval.id,
          isolatedWorkspaceVerified: Boolean(input.isolatedWorkspaceVerified),
        },
      })
      if (!readiness.ready) {
        return {
          status: 'needs_approval',
          requestId: input.requestId,
          error: {
            code: readiness.errorCode ?? 'SCENE_REFERENCES_NOT_READY',
            message: readiness.message,
          },
          data: { unapprovedOrMissingRefIds: readiness.unapprovedOrMissingRefIds },
        }
      }
      boundRefs = readiness.boundReferences
    } else {
      for (const refId of input.pertinentRefIds) {
        const node = graphRecord.graph.nodes[refId]
        if (!node || !node.currentLocalPath || !node.currentSha256 || !fs.existsSync(node.currentLocalPath)) {
          return {
            status: 'needs_approval',
            requestId: input.requestId,
            error: {
              code: 'REFERENCE_NOT_GENERATED',
              message: `Referência obrigatória "${refId}" ausente em disco para a cena ${input.sceneId}.`,
            },
          }
        }
        const humanOk = node.visuallyApprovedByHuman && node.status === 'approved'
        const pilotOk =
          pilotDelegationEnabled &&
          Boolean(node.pilotQcAcceptance?.accepted) &&
          node.pilotQcAcceptance?.criticalDefectsCount === 0 &&
          node.pilotQcAcceptance?.verifiedSha256 === node.currentSha256 &&
          node.pilotQcAcceptance?.authorizationId === input.approval.id
        if (!humanOk && !pilotOk) {
          return {
            status: 'needs_approval',
            requestId: input.requestId,
            error: {
              code: 'REFERENCE_AWAITING_HUMAN_VISUAL_APPROVAL',
              message: `Referência "${refId}" aguarda aprovação visual humana (ou aceite experimental pilot_qc_accepted válido).`,
            },
          }
        }
        boundRefs.push({
          refId: node.refId,
          bracketTag: node.bracketTag ?? `[${node.refId}]`,
          nodeKind: node.nodeKind,
          localPath: node.currentLocalPath,
          sha256: node.currentSha256,
          version: node.currentVersion,
          visuallyApprovedByHuman: node.visuallyApprovedByHuman,
          ...(pilotOk && !humanOk ? { pilotQcAcceptedOnly: true } : {}),
        })
      }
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
      initialStageLabel: `Preparando frame ${input.sceneId}`,
    })

    const provider = this.getProvider()
    let lease: { leaseId: string; release: () => void }
    try {
      lease = acquireFlowSessionLease('video_queue', 300_000)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sessão Chrome ocupada.'
      await jobManager.failJob({ jobId: asyncJob.jobId, errorCode: 'FLOW_SESSION_BUSY', errorMessage: msg })
      return {
        status: 'retryable_error',
        requestId: input.requestId,
        jobId: asyncJob.jobId,
        error: { code: 'FLOW_SESSION_BUSY', message: msg },
      }
    }

    try {
      await jobManager.recordCheckpoint({
        jobId: asyncJob.jobId,
        status: 'running',
        progressPercent: 12,
        stageLabel: 'Preflight FlowPilot selector-v6',
        checkpoint: 'preflight_flowpilot',
      })

      const preflight = await this.ensureCompatibleFlowPilot(provider, input.verifyDomSelectors ?? true)
      if (!preflight.ok) {
        await jobManager.failJob({ jobId: asyncJob.jobId, errorCode: preflight.code, errorMessage: preflight.message })
        return {
          status: 'fatal_error',
          requestId: input.requestId,
          jobId: asyncJob.jobId,
          error: { code: preflight.code, message: preflight.message },
        }
      }

      const caps = await provider.capabilities({ forceRefresh: true, probeMode: 'full' })
      const requestedModel = input.imageModel?.trim() || 'Nano Banana Pro'
      const matchedModel =
        caps.image.models.find((m) => m.id.toLowerCase() === requestedModel.toLowerCase()) ??
        caps.image.models[0]
      if (!matchedModel) {
        await jobManager.failJob({
          jobId: asyncJob.jobId,
          errorCode: 'FLOW_IMAGE_MODEL_UNAVAILABLE',
          errorMessage: 'Nenhum modelo de imagem disponível no Flow.',
        })
        return {
          status: 'fatal_error',
          requestId: input.requestId,
          jobId: asyncJob.jobId,
          error: { code: 'FLOW_IMAGE_MODEL_UNAVAILABLE', message: 'Nenhum modelo de imagem retornado por /models.' },
        }
      }

      const quotedCredits = quoteModelCredits(matchedModel.credits)
      if (quotedCredits == null) {
        await jobManager.failJob({
          jobId: asyncJob.jobId,
          errorCode: 'PROVIDER_COST_NOT_IDENTIFIED',
          errorMessage: 'Tarifa de imagem não identificada pelo provedor.',
        })
        return {
          status: 'fatal_error',
          requestId: input.requestId,
          jobId: asyncJob.jobId,
          error: { code: 'PROVIDER_COST_NOT_IDENTIFIED', message: 'Tarifa de imagem não identificada em /models.' },
        }
      }

      const creditsBefore = (await provider.getCredits(true))?.flowBalance?.credits ?? null
      const projectRootDir = project.projectFolderPath
        ? path.resolve(project.projectFolderPath)
        : path.join(process.cwd(), 'workspace', 'projects', project.id)

      const reservation = await withSerializedDbMutation(() => {
        const status = aiStudioRepository.getApprovalStatus(input.approval.id)
        if (status === 'revoked' || status === 'expired') {
          return { ok: false as const, code: `AUTHORIZATION_${status.toUpperCase()}`, message: `Autorização ${status}.` }
        }
        const summary = aiStudioRepository.getApprovalLedgerSummary(input.approval.id)
        if (
          input.approval.maxGeneratedImages != null &&
          summary.totalGeneratedImagesCount + 1 > input.approval.maxGeneratedImages
        ) {
          return {
            ok: false as const,
            code: 'BUDGET_IMAGES_EXCEEDED',
            message: `Teto de imagens excedido (${summary.totalGeneratedImagesCount} + 1 > ${input.approval.maxGeneratedImages}).`,
          }
        }
        if (
          input.approval.maxFlowCredits != null &&
          summary.committedOrReservedCredits + quotedCredits > input.approval.maxFlowCredits
        ) {
          return {
            ok: false as const,
            code: 'BUDGET_CREDITS_EXCEEDED',
            message: `Teto de créditos excedido (${summary.committedOrReservedCredits} + ${quotedCredits} > ${input.approval.maxFlowCredits}).`,
          }
        }
        const entry = aiStudioRepository.reserveCostLedgerEntry({
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          runId: input.runId,
          approvalId: input.approval.id,
          requestId: input.requestId,
          toolName: 'flow_generate_image',
          sceneNumber: input.sceneNumber,
          referenceId: input.sceneId,
          generatedImagesCount: 1,
          providerQuotedCredits: quotedCredits,
          isMock: false,
          reservedCredits: quotedCredits,
          reservedUsd: 0,
          initialStatus: 'reserved',
          metadata: {
            sceneId: input.sceneId,
            model: matchedModel.id,
            flowBalanceBefore: creditsBefore,
            compatRevision: preflight.revision,
          },
        })
        return { ok: true as const, entry }
      })

      if (!reservation.ok) {
        await jobManager.failJob({ jobId: asyncJob.jobId, errorCode: reservation.code, errorMessage: reservation.message })
        return {
          status: 'needs_approval',
          requestId: input.requestId,
          jobId: asyncJob.jobId,
          error: { code: reservation.code, message: reservation.message },
        }
      }

      const flowRefs: FlowRefSnapshot[] = []
      const sourceOrigins: Array<Record<string, unknown>> = []
      for (const ref of boundRefs) {
        const transport = await prepareAuditedReferenceTransport({
          sourceRefId: ref.refId,
          sourceNodeKind: ref.nodeKind,
          canonicalPath: ref.localPath,
          expectedCanonicalSha256: ref.sha256,
          projectRootDir,
          transportConfig: input.transportConfig ?? { maxLongEdgePx: 2560, ffmpegQscale: 2 },
        })
        flowRefs.push({
          id: ref.refId,
          name: ref.bracketTag.replace(/^\[|\]$/g, ''),
          type: ref.nodeKind.includes('architecture') ? 'cenario' : 'personagem',
          origin: 'project_folder',
          localPath: transport.dispatchedToProvider.filePath,
          fileHash: transport.dispatchedToProvider.sha256,
          approvalStatus: ref.visuallyApprovedByHuman ? 'approved' : 'pending',
          reusable: true,
          uploadRightsConsented: true,
        })
        sourceOrigins.push({
          refId: ref.refId,
          version: ref.version,
          originalPath: ref.localPath,
          originalSha256: ref.sha256,
          sentFilePath: transport.dispatchedToProvider.filePath,
          sentSha256: transport.dispatchedToProvider.sha256,
          pilotQcAcceptedOnly: Boolean(ref.pilotQcAcceptedOnly),
        })
      }

      const flowProjectId = input.flowProjectId ?? graphRecord.flowProjectId ?? undefined
      await jobManager.recordCheckpoint({
        jobId: asyncJob.jobId,
        status: 'awaiting_provider',
        progressPercent: 32,
        stageLabel: `Submetendo frame ${input.sceneId} (${matchedModel.id})`,
        checkpoint: 'submit_image',
      })

      let submittedJobId = ''
      try {
        const sub = await provider.submitImage({
          idempotencyKey: input.requestId,
          projectId: input.projectId,
          batchId: input.runId,
          sceneId: input.sceneId,
          sceneNumber: input.sceneNumber,
          prompt: input.prompt,
          variants: 1,
          references: flowRefs,
          settings: buildFlowSettings({
            imageModel: matchedModel.id,
            aspectRatio: input.aspectRatio ?? '16:9',
            variants: 1,
          }),
          flowProjectId,
          uploadRightsConsented: input.uploadRightsConsented ?? true,
        })
        submittedJobId = sub.externalJobId
        await jobManager.recordCheckpoint({
          jobId: asyncJob.jobId,
          status: 'awaiting_provider',
          progressPercent: 45,
          stageLabel: `Aguardando Flow (${submittedJobId})`,
          checkpoint: 'polling_provider',
          providerJobId: submittedJobId,
        })
        await withSerializedDbMutation(() => {
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: input.requestId,
            status: 'reserved',
            providerJobId: submittedJobId,
          })
        })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        await withSerializedDbMutation(() => {
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: input.requestId,
            status: 'uncertain_needs_reconciliation',
            errorCode: 'SUBMIT_TRANSPORT_ERROR',
            metadataPatch: { submitError: msg },
          })
        })
        await jobManager.failJob({ jobId: asyncJob.jobId, errorCode: 'SUBMIT_TRANSPORT_ERROR', errorMessage: msg })
        return {
          status: 'retryable_error',
          requestId: input.requestId,
          jobId: asyncJob.jobId,
          error: { code: 'SUBMIT_TRANSPORT_ERROR', message: msg },
        }
      }

      const pollMs = this.deps.pollIntervalMs ?? 2_000
      const deadline = Date.now() + (this.deps.maxPollTimeoutMs ?? 300_000)
      let finalJob = await provider.getJob(submittedJobId)
      while (
        Date.now() < deadline &&
        finalJob.status !== 'completed' &&
        finalJob.status !== 'failed' &&
        finalJob.status !== 'cancelled'
      ) {
        await new Promise((r) => setTimeout(r, pollMs))
        finalJob = await provider.getJob(submittedJobId)
      }

      if (finalJob.status !== 'completed' || !finalJob.assets || finalJob.assets.length === 0) {
        const code = finalJob.status === 'failed' ? 'FLOW_GENERATION_FAILED' : 'FLOW_POLL_TIMEOUT'
        const statusNext = finalJob.status === 'failed' ? 'released' : 'uncertain_needs_reconciliation'
        await withSerializedDbMutation(() => {
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: input.requestId,
            status: statusNext,
            actualCredits: statusNext === 'released' ? 0 : null,
            generatedImagesCount: statusNext === 'released' ? 0 : 1,
            errorCode: code,
          })
        })
        await jobManager.failJob({
          jobId: asyncJob.jobId,
          errorCode: code,
          errorMessage: finalJob.errorMessage || `Job ${finalJob.status}`,
        })
        return {
          status: statusNext === 'released' ? 'fatal_error' : 'retryable_error',
          requestId: input.requestId,
          jobId: asyncJob.jobId,
          error: { code, message: finalJob.errorMessage || `Geração do frame ${input.sceneId} não concluída.` },
        }
      }

      await jobManager.recordCheckpoint({
        jobId: asyncJob.jobId,
        status: 'downloading',
        progressPercent: 80,
        stageLabel: `Baixando frame ${input.sceneId}`,
        checkpoint: 'downloading_asset',
      })
      const existingAssets = aiStudioRepository
        .listSceneAssetsByRun(input.runId, input.ownerUserId)
        .filter((a) => a.sceneNumber === input.sceneNumber && a.assetRole === 'frame_image')
      const nextVersion = existingAssets.reduce((m, a) => Math.max(m, a.version), 0) + 1
      const relPath = path.join('06_Imagens', `${input.sceneId}_frame_v${nextVersion}.png`)
      const absPath = resolveSafeProjectPath(projectRootDir, relPath)
      const downloaded = await provider.downloadAsset(finalJob.assets[0]!, absPath)
      const buf = fs.readFileSync(downloaded.filePath)
      const dims = extractBinaryImageDimensions(buf)
      const sha256 = sha256Buffer(buf)
      const actualCredits = typeof finalJob.creditsUsed === 'number' ? finalJob.creditsUsed : quotedCredits
      const creditsAfter = (await provider.getCredits(true))?.flowBalance?.credits ?? null

      const savedAsset = await withSerializedDbMutation(() => {
        aiStudioRepository.updateCostLedgerEntryStatus({
          requestId: input.requestId,
          status: 'committed',
          actualCredits,
          actualUsd: 0,
          generatedImagesCount: 1,
          providerJobId: submittedJobId,
          metadataPatch: { flowBalanceAfter: creditsAfter, sha256, width: dims.width, height: dims.height },
        })
        return aiStudioRepository.saveSceneAsset({
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          runId: input.runId,
          sceneNumber: input.sceneNumber,
          sceneId: input.sceneId,
          assetRole: 'frame_image',
          version: nextVersion,
          localPath: downloaded.filePath,
          relativePath: toProjectRelativePath(projectRootDir, downloaded.filePath),
          sha256,
          fileSize: buf.length,
          mimeType: downloaded.mimeType,
          width: dims.width,
          height: dims.height,
          provider: 'google_flow_flowpilot',
          modelUsed: matchedModel.id,
          externalJobId: submittedJobId,
          promptUsed: input.prompt,
          creditsUsed: actualCredits,
          usdUsed: 0,
          sourceOrigins,
          approvalStatus: 'pending',
          pilotQcAccepted: false,
          lockedByHuman: false,
        })
      })

      writeAtomicJsonArtifact(
        projectRootDir,
        '10_Controle',
        `frame-${input.sceneId}-v${nextVersion}-meta.json`,
        { asset: savedAsset, flowBalanceBefore: creditsBefore, flowBalanceAfter: creditsAfter },
      )

      await jobManager.completeJob({
        jobId: asyncJob.jobId,
        providerJobId: submittedJobId,
        result: {
          assetId: savedAsset.id,
          localPath: savedAsset.localPath,
          sha256,
          width: dims.width,
          height: dims.height,
          actualCredits,
        },
      })

      return {
        status: 'ok',
        requestId: input.requestId,
        jobId: asyncJob.jobId,
        cost: { estimatedCredits: quotedCredits, confirmedCredits: actualCredits, mock: false },
        data: { asset: savedAsset, flowBalanceBefore: creditsBefore, flowBalanceAfter: creditsAfter },
      }
    } finally {
      await provider.ensureSafeAcceptUploadRightsFalse().catch(() => undefined)
      lease.release()
    }
  }

  async generateBrollVideo(input: {
    requestId: string
    ownerUserId: string
    projectId: string
    runId: string
    approval: AiStudioApproval
    sceneNumber: number
    sceneId: string
    prompt: string
    initialFramePath?: string | null
    videoModel?: string
    durationSec?: number
    aspectRatio?: '16:9' | '9:16'
    /** Qualidade de download/upscale Veo. Padrão econômico: `original` (720p, 0 cr. de upscale). */
    downloadQuality?: FlowVideoDownloadQuality
    /** Exigido explicitamente para upscale pago (`1080p` ou `4k`). Nunca habilitado automaticamente. */
    authorizePaidUpscale?: boolean
    flowProjectId?: string
    uploadRightsConsented?: boolean
    verifyDomSelectors?: boolean
  }): Promise<ToolResultEnvelope> {
    const project = projectRepository.get(input.projectId)
    if (!project) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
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
    let lease: { leaseId: string; release: () => void }
    try {
      lease = acquireFlowSessionLease('video_queue', 480_000)
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Sessão Flow ocupada.'
      await jobManager.failJob({ jobId: asyncJob.jobId, errorCode: 'FLOW_SESSION_BUSY', errorMessage: msg })
      return {
        status: 'retryable_error',
        requestId: input.requestId,
        jobId: asyncJob.jobId,
        error: { code: 'FLOW_SESSION_BUSY', message: msg },
      }
    }

    try {
      const preflight = await this.ensureCompatibleFlowPilot(provider, input.verifyDomSelectors ?? true)
      if (!preflight.ok) {
        await jobManager.failJob({ jobId: asyncJob.jobId, errorCode: preflight.code, errorMessage: preflight.message })
        return {
          status: 'fatal_error',
          requestId: input.requestId,
          jobId: asyncJob.jobId,
          error: { code: preflight.code, message: preflight.message },
        }
      }

      const caps = await provider.capabilities({ forceRefresh: true, probeMode: 'full' })
      const videoModels = caps.imageToVideo.models.length > 0 ? caps.imageToVideo.models : caps.directVideo.models
      const preferredOrder = [
        input.videoModel?.trim(),
        'Veo 3.1 - Lite [Lower Priority]',
        'Veo 3.1 - Lite',
        'Veo 3.1 - Fast Leaving Dec 5',
      ].filter((x): x is string => Boolean(x))

      let matchedModel = videoModels.find(
        (m) => preferredOrder[0] && m.id.toLowerCase() === preferredOrder[0].toLowerCase(),
      )
      if (!matchedModel) {
        for (const name of preferredOrder) {
          matchedModel = videoModels.find((m) => m.id.toLowerCase() === name.toLowerCase())
          if (matchedModel) break
        }
      }
      if (!matchedModel) {
        await jobManager.failJob({
          jobId: asyncJob.jobId,
          errorCode: 'FLOW_VIDEO_MODEL_UNAVAILABLE',
          errorMessage: 'Nenhum modelo Veo compatível disponível em /models.',
        })
        return {
          status: 'fatal_error',
          requestId: input.requestId,
          jobId: asyncJob.jobId,
          error: { code: 'FLOW_VIDEO_MODEL_UNAVAILABLE', message: 'Nenhum modelo Veo disponível dentro do teto.' },
        }
      }

      const availDurations = matchedModel.durations ?? [8]
      const duration =
        input.durationSec && availDurations.includes(input.durationSec)
          ? input.durationSec
          : availDurations.includes(8)
            ? 8
            : availDurations[0] ?? 8
      const baseQuotedCredits = quoteModelCredits(matchedModel.credits, duration)
      if (baseQuotedCredits == null) {
        await jobManager.failJob({
          jobId: asyncJob.jobId,
          errorCode: 'PROVIDER_COST_NOT_IDENTIFIED',
          errorMessage: `Tarifa de vídeo não identificada para ${matchedModel.id}.`,
        })
        return {
          status: 'fatal_error',
          requestId: input.requestId,
          jobId: asyncJob.jobId,
          error: { code: 'PROVIDER_COST_NOT_IDENTIFIED', message: `Tarifa não identificada para ${matchedModel.id}.` },
        }
      }

      const chosenDownloadQuality: FlowVideoDownloadQuality = input.downloadQuality ?? 'original'
      const qualityMeta = FLOW_VIDEO_DOWNLOAD_QUALITY_META[chosenDownloadQuality]
      const estimatedUpscaleCredits = qualityMeta.upscaleCreditsEstimate
      const totalQuotedCredits = baseQuotedCredits + estimatedUpscaleCredits

      // Proteção financeira: NUNCA consome créditos de upscale (1080p/4K) sem autorização explícita.
      if (qualityMeta.requiresExplicitUpscaleAuthorization && !input.authorizePaidUpscale) {
        const msg = `Upscale de vídeo para ${qualityMeta.shortLabel} tem custo adicional estimado de +${estimatedUpscaleCredits} crédito(s) (total estimado: ${totalQuotedCredits} cr.). Exige autorização explícita (authorizePaidUpscale=true) ou use 720p Original (0 cr. de upscale).`
        await jobManager.failJob({
          jobId: asyncJob.jobId,
          errorCode: 'VIDEO_UPSCALE_AUTHORIZATION_REQUIRED',
          errorMessage: msg,
        })
        return {
          status: 'needs_approval',
          requestId: input.requestId,
          jobId: asyncJob.jobId,
          error: { code: 'VIDEO_UPSCALE_AUTHORIZATION_REQUIRED', message: msg },
          data: {
            downloadQuality: chosenDownloadQuality,
            baseQuotedCredits,
            estimatedUpscaleCredits,
            totalQuotedCredits,
          },
        }
      }

      const creditsBefore = (await provider.getCredits(true))?.flowBalance?.credits ?? null
      const reservation = await withSerializedDbMutation(() => {
        const status = aiStudioRepository.getApprovalStatus(input.approval.id)
        if (status === 'revoked' || status === 'expired') {
          return { ok: false as const, code: `AUTHORIZATION_${status.toUpperCase()}`, message: `Autorização ${status}.` }
        }
        const summary = aiStudioRepository.getApprovalLedgerSummary(input.approval.id)
        if (
          input.approval.maxVeoVideos != null &&
          summary.totalGeneratedVideosCount + 1 > input.approval.maxVeoVideos
        ) {
          return {
            ok: false as const,
            code: 'BUDGET_VEO_VIDEOS_EXCEEDED',
            message: `Teto de vídeos Veo excedido (${summary.totalGeneratedVideosCount} + 1 > ${input.approval.maxVeoVideos}).`,
          }
        }
        if (
          input.approval.maxFlowCredits != null &&
          summary.committedOrReservedCredits + totalQuotedCredits > input.approval.maxFlowCredits
        ) {
          return {
            ok: false as const,
            code: 'BUDGET_CREDITS_EXCEEDED',
            message: `Teto de créditos excedido (${summary.committedOrReservedCredits} + ${totalQuotedCredits} [${baseQuotedCredits} geração + ${estimatedUpscaleCredits} upscale ${qualityMeta.shortLabel}] > ${input.approval.maxFlowCredits}).`,
          }
        }
        const entry = aiStudioRepository.reserveCostLedgerEntry({
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          runId: input.runId,
          approvalId: input.approval.id,
          requestId: input.requestId,
          toolName: 'flow_generate_broll',
          sceneNumber: input.sceneNumber,
          referenceId: input.sceneId,
          generatedVideosCount: 1,
          providerQuotedCredits: totalQuotedCredits,
          isMock: false,
          reservedCredits: totalQuotedCredits,
          reservedUsd: 0,
          initialStatus: 'reserved',
          metadata: {
            sceneId: input.sceneId,
            model: matchedModel.id,
            duration,
            downloadQuality: chosenDownloadQuality,
            baseQuotedCredits,
            estimatedUpscaleCredits,
            flowBalanceBefore: creditsBefore,
          },
        })
        return { ok: true as const, entry }
      })

      if (!reservation.ok) {
        await jobManager.failJob({ jobId: asyncJob.jobId, errorCode: reservation.code, errorMessage: reservation.message })
        return {
          status: 'needs_approval',
          requestId: input.requestId,
          jobId: asyncJob.jobId,
          error: { code: reservation.code, message: reservation.message },
        }
      }

      const projectRootDir = project.projectFolderPath
        ? path.resolve(project.projectFolderPath)
        : path.join(process.cwd(), 'workspace', 'projects', project.id)
      const graphRecord = aiStudioRepository.getVisualDependencyGraph(input.runId, input.ownerUserId)
      const flowProjectId = input.flowProjectId ?? graphRecord?.flowProjectId ?? undefined

      let startImageTransportPath: string | null = null
      const sourceOrigins: Array<Record<string, unknown>> = []
      if (input.initialFramePath && fs.existsSync(input.initialFramePath)) {
        const frameBuf = fs.readFileSync(input.initialFramePath)
        const frameSha = sha256Buffer(frameBuf)
        const transport = await prepareAuditedReferenceTransport({
          sourceRefId: `${input.sceneId}-startframe`,
          canonicalPath: input.initialFramePath,
          expectedCanonicalSha256: frameSha,
          projectRootDir,
          transportConfig: { maxLongEdgePx: 2560, ffmpegQscale: 2 },
        })
        startImageTransportPath = transport.dispatchedToProvider.filePath
        sourceOrigins.push({
          role: 'initial_frame',
          originalPath: input.initialFramePath,
          originalSha256: frameSha,
          sentFilePath: transport.dispatchedToProvider.filePath,
          sentSha256: transport.dispatchedToProvider.sha256,
        })
      }

      await jobManager.recordCheckpoint({
        jobId: asyncJob.jobId,
        status: 'awaiting_provider',
        progressPercent: 30,
        stageLabel: `Submetendo vídeo Veo ${input.sceneId} (${matchedModel.id})`,
        checkpoint: 'submit_video',
      })

      // Google Flow para Veo 3.1 Lite não expõe chip de resolução no popover de settings
      // ("Available: none"); omitir `resolution` evita rejeição `option_not_available`.
      const chosenResolution = ''
      const supportedDurations = matchedModel.durations ?? []
      const chosenDurationForApi = supportedDurations.length > 0 ? duration : 0

      let submittedJobId = ''
      try {
        const sub = await provider.submitVideo({
          idempotencyKey: input.requestId,
          projectId: input.projectId,
          batchId: input.runId,
          sceneId: input.sceneId,
          sceneNumber: input.sceneNumber,
          mode: startImageTransportPath ? 'image_to_video' : 'direct_video',
          prompt: input.prompt,
          sourceImagePath: startImageTransportPath,
          references: [],
          settings: buildFlowSettings({
            videoModel: matchedModel.id,
            aspectRatio: input.aspectRatio ?? '16:9',
            durationSec: chosenDurationForApi,
            resolution: chosenResolution,
            videoDownloadQuality: chosenDownloadQuality,
          }),
          flowProjectId,
          uploadRightsConsented: input.uploadRightsConsented ?? true,
        })
        submittedJobId = sub.externalJobId
        await jobManager.recordCheckpoint({
          jobId: asyncJob.jobId,
          status: 'awaiting_provider',
          progressPercent: 45,
          stageLabel: `Aguardando Veo (${submittedJobId})`,
          checkpoint: 'polling_video',
          providerJobId: submittedJobId,
        })
        await withSerializedDbMutation(() => {
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: input.requestId,
            status: 'reserved',
            providerJobId: submittedJobId,
          })
        })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        await withSerializedDbMutation(() => {
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: input.requestId,
            status: 'uncertain_needs_reconciliation',
            errorCode: 'SUBMIT_VIDEO_TRANSPORT_ERROR',
            metadataPatch: { submitError: msg },
          })
        })
        await jobManager.failJob({ jobId: asyncJob.jobId, errorCode: 'SUBMIT_VIDEO_TRANSPORT_ERROR', errorMessage: msg })
        return {
          status: 'retryable_error',
          requestId: input.requestId,
          jobId: asyncJob.jobId,
          error: { code: 'SUBMIT_VIDEO_TRANSPORT_ERROR', message: msg },
        }
      }

      const pollMs = this.deps.pollIntervalMs ?? 3_000
      const deadline = Date.now() + (this.deps.maxPollTimeoutMs ?? 480_000)
      let finalJob = await provider.getJob(submittedJobId)
      while (
        Date.now() < deadline &&
        finalJob.status !== 'completed' &&
        finalJob.status !== 'failed' &&
        finalJob.status !== 'cancelled'
      ) {
        await new Promise((r) => setTimeout(r, pollMs))
        finalJob = await provider.getJob(submittedJobId)
      }

      if (finalJob.status !== 'completed' || !finalJob.assets || finalJob.assets.length === 0) {
        const code = finalJob.status === 'failed' ? 'FLOW_VIDEO_GENERATION_FAILED' : 'FLOW_VIDEO_POLL_TIMEOUT'
        const statusNext = finalJob.status === 'failed' ? 'released' : 'uncertain_needs_reconciliation'
        await withSerializedDbMutation(() => {
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: input.requestId,
            status: statusNext,
            actualCredits: statusNext === 'released' ? 0 : null,
            generatedVideosCount: statusNext === 'released' ? 0 : 1,
            errorCode: code,
          })
        })
        await jobManager.failJob({
          jobId: asyncJob.jobId,
          errorCode: code,
          errorMessage: finalJob.errorMessage || `Vídeo ${finalJob.status}`,
        })
        return {
          status: statusNext === 'released' ? 'fatal_error' : 'retryable_error',
          requestId: input.requestId,
          jobId: asyncJob.jobId,
          error: { code, message: finalJob.errorMessage || `Geração de vídeo ${input.sceneId} não concluída.` },
        }
      }

      await jobManager.recordCheckpoint({
        jobId: asyncJob.jobId,
        status: 'downloading',
        progressPercent: 82,
        stageLabel: `Baixando MP4 Veo ${input.sceneId}`,
        checkpoint: 'downloading_video',
      })
      const existingAssets = aiStudioRepository
        .listSceneAssetsByRun(input.runId, input.ownerUserId)
        .filter((a) => a.sceneNumber === input.sceneNumber && a.assetRole === 'broll_video')
      const nextVersion = existingAssets.reduce((m, a) => Math.max(m, a.version), 0) + 1
      const relPath = path.join('07_Videos', `${input.sceneId}_broll_v${nextVersion}.mp4`)
      const absPath = resolveSafeProjectPath(projectRootDir, relPath)
      const downloaded = await provider.downloadAsset(finalJob.assets[0]!, absPath)
      const buf = fs.readFileSync(downloaded.filePath)
      const sha256 = sha256Buffer(buf)
      const probe = await probeVideo(downloaded.filePath).catch(() => null)
      const actualCredits = typeof finalJob.creditsUsed === 'number' ? finalJob.creditsUsed : totalQuotedCredits
      const creditsAfter = (await provider.getCredits(true))?.flowBalance?.credits ?? null

      const savedAsset: AiStudioSceneAssetRecord = await withSerializedDbMutation(() => {
        aiStudioRepository.updateCostLedgerEntryStatus({
          requestId: input.requestId,
          status: 'committed',
          actualCredits,
          actualUsd: 0,
          generatedVideosCount: 1,
          providerJobId: submittedJobId,
          metadataPatch: {
            flowBalanceAfter: creditsAfter,
            sha256,
            probe,
            downloadQuality: chosenDownloadQuality,
            baseQuotedCredits,
            estimatedUpscaleCredits,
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
          mimeType: downloaded.mimeType || 'video/mp4',
          width: probe?.width ?? null,
          height: probe?.height ?? null,
          durationSec: probe?.duration ?? duration,
          fps: probe?.fps ?? null,
          provider: 'google_flow_veo',
          modelUsed: matchedModel.id,
          externalJobId: submittedJobId,
          promptUsed: input.prompt,
          creditsUsed: actualCredits,
          usdUsed: 0,
          sourceOrigins,
          qcReport: {
            technicalProbe: probe,
            audioWillBeMutedInTimeline: true,
            downloadQuality: chosenDownloadQuality,
            estimatedUpscaleCredits,
          },
          approvalStatus: 'pending',
          pilotQcAccepted: false,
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
          downloadQuality: chosenDownloadQuality,
          baseQuotedCredits,
          estimatedUpscaleCredits,
          flowBalanceBefore: creditsBefore,
          flowBalanceAfter: creditsAfter,
        },
      )

      await jobManager.completeJob({
        jobId: asyncJob.jobId,
        providerJobId: submittedJobId,
        result: {
          assetId: savedAsset.id,
          localPath: savedAsset.localPath,
          sha256,
          durationSec: savedAsset.durationSec,
          downloadQuality: chosenDownloadQuality,
          actualCredits,
        },
      })

      return {
        status: 'ok',
        requestId: input.requestId,
        jobId: asyncJob.jobId,
        cost: { estimatedCredits: totalQuotedCredits, confirmedCredits: actualCredits, mock: false },
        data: {
          asset: savedAsset,
          probe,
          downloadQuality: chosenDownloadQuality,
          baseQuotedCredits,
          estimatedUpscaleCredits,
          flowBalanceBefore: creditsBefore,
          flowBalanceAfter: creditsAfter,
        },
      }
    } finally {
      await provider.ensureSafeAcceptUploadRightsFalse().catch(() => undefined)
      lease.release()
    }
  }
}

export const defaultFlowSceneAndBrollService = new FlowSceneAndBrollService()
