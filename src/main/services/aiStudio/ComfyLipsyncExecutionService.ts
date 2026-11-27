import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AiStudioApproval } from '../../../shared/aiStudio/types'
import type { ToolResultEnvelope } from '../../../shared/aiStudio/contracts'
import {
  buildComfySceneWorkflow,
  comfyOutputPrefix,
  comfyRunpodProxyUrl,
  comfyUploadName,
  pickComfyVideoOutput,
  randomComfySeed,
} from '../../../shared/comfy'
import { comfyDurationSeconds } from '../../../shared/lipSyncRefs'
import {
  POC_4C_LIPSYNC_WORKFLOW_SELECTION,
  resolveLipsyncWorkflowProfile,
  verifyWorkflowCompilationPreservesFixedParameters,
  type LipsyncWorkflowSelection,
} from '../../../shared/aiStudio/lipsyncWorkflowProfiles'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { projectRepository } from '../../repositories/projectRepository'
import { ComfyClient, ComfyUnreachableError, comfyExecutionError } from '../comfy/ComfyClient'
import { sqliteComfyStore } from '../comfy/comfyStore'
import { RunpodClientV2 } from '../comfy/runpod/RunpodClientV2'
import { summarizeGpuType, summarizeV2Pod } from '../comfy/runpod/mapRunpodV2'
import {
  rankCompatibleRunpodPodsForLipsync,
  type RankedRunpodPodCandidate,
} from '../../../shared/aiStudio/ltx23Provisioning'
import {
  inspectAndProvisionLtx23Pod,
  readPodLtx23InventoryCache,
  writePodLtx23InventoryCacheEntry,
  type Ltx23ProvisioningResult,
} from './Ltx23PodProvisioningService'
import { runFfmpegResult } from '../audio/ffmpeg'
import { probeVideo } from '../media/ffmpegVideo'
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
  defaultRunpodPilotWatchdog,
  type RunpodPilotWatchdog,
} from './RunpodPilotWatchdog'

export interface ComfyLipsyncDeps {
  getRunpodApiKey?: () => string
  getComfyAuthToken?: () => string
  getHfToken?: () => string
  createRunpodClient?: (apiKey: string) => RunpodClientV2
  createComfyClient?: (baseUrl: string, authToken?: string) => ComfyClient
  watchdog?: RunpodPilotWatchdog
  asyncJobManager?: AiStudioAsyncJobManager
  bootPollIntervalMs?: number
  pollIntervalMs?: number
  provisionPollIntervalMs?: number
  provisionTimeoutMs?: number
  fetchFn?: typeof fetch
  skipProvisioning?: boolean
}

export type PodAttemptRecord = {
  podId: string
  podName: string
  gpuType: string | null
  vramGb: number | null
  costPerHr: number | null
  outcome: 'succeeded' | 'host_unavailable' | 'comfy_boot_timeout' | 'provisioning_failed' | 'error'
  detail: string
  accruedUsd: number
  stopVerified: boolean | null
}

const COMFY_IMAGE_TRANSPORT_THRESHOLD_BYTES = 8 * 1024 * 1024

/**
 * Reduz apenas uma cópia temporária de transporte para 1920px (PNG lossless Lanczos) quando o frame
 * 4K/5K excede 8 MB, evitando HTTP 413 no proxy RunPod sem alterar o master em disco.
 * O próprio workflow LTX-2.3 redimensiona internamente para 1280×720 (`ResizeImageMaskNode`).
 */
async function prepareComfyUploadImage(imagePath: string): Promise<{ uploadPath: string; cleanupPath: string | null }> {
  try {
    const stat = fs.statSync(imagePath)
    if (stat.size <= COMFY_IMAGE_TRANSPORT_THRESHOLD_BYTES) {
      return { uploadPath: imagePath, cleanupPath: null }
    }
    const tmpPng = path.join(os.tmpdir(), `atlas-comfy-upload-${crypto.randomUUID().slice(0, 8)}.png`)
    const res = await runFfmpegResult(
      ['-y', '-i', imagePath, '-vf', "scale='min(1920,iw)':-2:flags=lanczos", '-frames:v', '1', tmpPng],
      { timeoutMs: 45_000 },
    )
    if (res.code === 0 && fs.existsSync(tmpPng)) {
      const tmpStat = fs.statSync(tmpPng)
      if (tmpStat.size > 0 && tmpStat.size < stat.size) {
        return { uploadPath: tmpPng, cleanupPath: tmpPng }
      }
      fs.rmSync(tmpPng, { force: true })
    } else if (fs.existsSync(tmpPng)) {
      fs.rmSync(tmpPng, { force: true })
    }
  } catch {
    /* fallback seguro para o arquivo original */
  }
  return { uploadPath: imagePath, cleanupPath: null }
}

async function trimVideoToExactDuration(videoPath: string, targetDurationSec: number): Promise<void> {
  if (!Number.isFinite(targetDurationSec) || targetDurationSec <= 0.2) return
  const tmpOut = `${videoPath}.trimmed.mp4`
  const res = await runFfmpegResult(
    ['-y', '-i', videoPath, '-t', targetDurationSec.toFixed(3), '-c', 'copy', tmpOut],
    { timeoutMs: 60_000 },
  )
  if (res.code === 0 && fs.existsSync(tmpOut)) {
    fs.renameSync(tmpOut, videoPath)
  } else if (fs.existsSync(tmpOut)) {
    fs.unlinkSync(tmpOut)
  }
}

export class ComfyLipsyncExecutionService {
  private readonly deps: ComfyLipsyncDeps

  constructor(deps: ComfyLipsyncDeps = {}) {
    this.deps = deps
  }

  private resolveApiKey(): string {
    if (this.deps.getRunpodApiKey) return this.deps.getRunpodApiKey().trim()
    try {
      const fromStore = sqliteComfyStore.getRunpodApiKey().trim()
      if (fromStore) return fromStore
    } catch {
      /* fora do Electron ou DB sem chave */
    }
    return (process.env.RUNPOD_API_KEY ?? '').trim()
  }

  private resolveComfyAuthToken(): string {
    if (this.deps.getComfyAuthToken) return this.deps.getComfyAuthToken().trim()
    try {
      return sqliteComfyStore.getComfyAuthTokenSafe().trim()
    } catch {
      return ''
    }
  }

  private resolveHfToken(): string {
    if (this.deps.getHfToken) return this.deps.getHfToken().trim()
    try {
      return sqliteComfyStore.getHfTokenSafe().trim()
    } catch {
      return (process.env.HF_TOKEN ?? '').trim()
    }
  }

  async preflightRunpodAndComfy(input?: {
    preferredPodId?: string
    authorizedPodIds?: string[]
    knownLtx23ReadyPodIds?: string[]
    comfyBaseUrlOverride?: string
  }): Promise<{
    runpodApiKeyAvailable: boolean
    comfyDirectUrlAvailable: boolean
    pod: {
      id: string
      name: string
      status: string
      gpuType: string | null
      vramGb?: number | null
      costPerHr: number | null
      comfyUrl: string | null
      selectionReasons?: string[]
    } | null
    fallbackPods?: Array<{
      id: string
      name: string
      status: string
      gpuType: string | null
      vramGb?: number | null
      costPerHr: number | null
      comfyUrl: string | null
      selectionReasons?: string[]
    }>
    rankedCandidates?: RankedRunpodPodCandidate[]
    comfyReachable: boolean
    error?: string
  }> {
    const directUrl = input?.comfyBaseUrlOverride?.trim() || ''
    if (directUrl) {
      try {
        const client =
          this.deps.createComfyClient?.(directUrl, this.resolveComfyAuthToken()) ??
          new ComfyClient(directUrl, { authToken: this.resolveComfyAuthToken() })
        await client.systemStatsRaw()
        return {
          runpodApiKeyAvailable: Boolean(this.resolveApiKey()),
          comfyDirectUrlAvailable: true,
          pod: null,
          comfyReachable: true,
        }
      } catch (err) {
        return {
          runpodApiKeyAvailable: Boolean(this.resolveApiKey()),
          comfyDirectUrlAvailable: false,
          pod: null,
          comfyReachable: false,
          error: err instanceof Error ? err.message : String(err),
        }
      }
    }

    const apiKey = this.resolveApiKey()
    if (!apiKey) {
      return {
        runpodApiKeyAvailable: false,
        comfyDirectUrlAvailable: false,
        pod: null,
        comfyReachable: false,
        error:
          'Chave API RunPod indisponível neste processo (chave do modo manual protegida por DPAPI/Electron).',
      }
    }

    try {
      const rp = this.deps.createRunpodClient?.(apiKey) ?? new RunpodClientV2({ apiKey })
      const [pods, gpuCatalogRaw] = await Promise.all([
        rp.listPods(),
        typeof rp.listGpuTypes === 'function'
          ? rp.listGpuTypes({ includeAvailability: false }).catch(() => [])
          : Promise.resolve([]),
      ])
      const summarized = pods.map((p) => summarizeV2Pod(p))
      const catalog = gpuCatalogRaw.map((g) => summarizeGpuType(g))
      let configuredPodId: string | null = null
      try {
        const cfg = sqliteComfyStore.getConfig()
        configuredPodId =
          cfg.runpodPreferredPodId?.trim() ||
          cfg.baseUrl?.match(/https?:\/\/([a-z0-9]+)-8188\.proxy\.runpod\.net/i)?.[1] ||
          null
      } catch {
        configuredPodId = null
      }
      const preferredId = input?.preferredPodId?.trim() || configuredPodId
      const ranked = rankCompatibleRunpodPodsForLipsync(summarized, {
        catalog,
        preferredPodId: preferredId,
        authorizedPodIds: input?.authorizedPodIds,
        knownLtx23ReadyPodIds: input?.knownLtx23ReadyPodIds,
      })

      const preferred = ranked[0] ?? null
      if (!preferred) {
        return {
          runpodApiKeyAvailable: true,
          comfyDirectUrlAvailable: false,
          pod: null,
          fallbackPods: [],
          rankedCandidates: [],
          comfyReachable: false,
          error: 'Nenhum Pod RunPod compatível (porta 8188 + VRAM adequada) encontrado na conta.',
        }
      }

      const comfyUrl = preferred.comfyUrl || comfyRunpodProxyUrl(preferred.id)
      const isRunning = String(preferred.status ?? '').toUpperCase() === 'RUNNING'
      let comfyReachable = false
      if (isRunning) {
        try {
          const client =
            this.deps.createComfyClient?.(comfyUrl, this.resolveComfyAuthToken()) ??
            new ComfyClient(comfyUrl, { authToken: this.resolveComfyAuthToken() })
          await client.systemStatsRaw()
          comfyReachable = true
        } catch {
          comfyReachable = false
        }
      }

      const fallbackPods = ranked.slice(1).map((p) => ({
        id: p.id,
        name: p.name,
        status: p.status,
        gpuType: p.gpuType,
        vramGb: p.vramGb,
        costPerHr: p.costPerHr,
        comfyUrl: p.comfyUrl,
        selectionReasons: p.selectionReasons,
      }))

      return {
        runpodApiKeyAvailable: true,
        comfyDirectUrlAvailable: comfyReachable,
        pod: {
          id: preferred.id,
          name: preferred.name,
          status: preferred.status,
          gpuType: preferred.gpuType,
          vramGb: preferred.vramGb,
          costPerHr: preferred.costPerHr,
          comfyUrl,
          selectionReasons: preferred.selectionReasons,
        },
        fallbackPods,
        rankedCandidates: ranked,
        comfyReachable,
      }
    } catch (err) {
      return {
        runpodApiKeyAvailable: true,
        comfyDirectUrlAvailable: false,
        pod: null,
        comfyReachable: false,
        error: err instanceof Error ? err.message : String(err),
      }
    }
  }

  async executeLipsyncGeneration(input: {
    requestId: string
    ownerUserId: string
    projectId: string
    runId: string
    approval: AiStudioApproval
    sceneNumber: number
    sceneId: string
    prompt: string
    imagePath: string
    audioPath: string
    audioDurationSec: number
    workflowSelection?: LipsyncWorkflowSelection
    preferredPodId?: string
    authorizedPodIds?: string[]
    comfyBaseUrlOverride?: string
    keepPodAliveForBatch?: boolean
    estimatedUsd?: number
  }): Promise<ToolResultEnvelope> {
    if (!fs.existsSync(input.imagePath)) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'SCENE_IMAGE_MISSING', message: `Frame inicial não encontrado: ${input.imagePath}` },
      }
    }
    if (!fs.existsSync(input.audioPath)) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'SCENE_AUDIO_MISSING', message: `Áudio WAV da cena não encontrado: ${input.audioPath}` },
      }
    }

    const project = projectRepository.get(input.projectId)
    if (!project) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: { code: 'PROJECT_NOT_FOUND', message: 'Projeto não encontrado.' },
      }
    }

    const profile = resolveLipsyncWorkflowProfile(input.workflowSelection ?? POC_4C_LIPSYNC_WORKFLOW_SELECTION)
    const durationSec = comfyDurationSeconds(input.audioDurationSec, 1) ?? Math.max(2, Math.ceil(input.audioDurationSec))
    const seed = randomComfySeed()
    const batchKey = input.runId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 8) || 'pilot'
    const uploadImgName = comfyUploadName(batchKey, input.sceneNumber, path.extname(input.imagePath) || '.png')
    const uploadAudName = comfyUploadName(batchKey, input.sceneNumber, path.extname(input.audioPath) || '.wav')
    const sceneInput = {
      imageName: uploadImgName,
      audioName: uploadAudName,
      prompt: input.prompt,
      duration: durationSec,
      seed,
      outputPrefix: comfyOutputPrefix(batchKey, input.sceneNumber),
      enhancePrompt: false,
    }
    const fixedCheck = verifyWorkflowCompilationPreservesFixedParameters(profile, sceneInput)
    if (!fixedCheck.fixedParametersPreserved) {
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        error: {
          code: 'WORKFLOW_FIXED_PARAMETERS_ALTERED',
          message: `Compilação alterou campos não permitidos: ${fixedCheck.unexpectedChangedFieldPaths.join(', ')}`,
        },
      }
    }

    const jobManager = this.deps.asyncJobManager ?? defaultAiStudioAsyncJobManager
    const watchdog = this.deps.watchdog ?? defaultRunpodPilotWatchdog
    const asyncJob = await jobManager.createOrResumeJob({
      requestId: input.requestId,
      ownerUserId: input.ownerUserId,
      projectId: input.projectId,
      runId: input.runId,
      toolName: 'comfy_generate_lipsync',
      targetRefId: input.sceneId,
      sceneNumber: input.sceneNumber,
      initialStageLabel: `Preflight ComfyUI (${profile.profileId})`,
    })

    const projectRootDir = project.projectFolderPath
      ? path.resolve(project.projectFolderPath)
      : path.join(process.cwd(), 'workspace', 'projects', project.id)
    const podInventoryCache = readPodLtx23InventoryCache(projectRootDir)
    const knownLtx23ReadyPodIds = Object.values(podInventoryCache)
      .filter((entry) => entry.nodesOk && entry.allModelsReady)
      .map((entry) => entry.podId)

    const preflight = await this.preflightRunpodAndComfy({
      preferredPodId: input.preferredPodId,
      authorizedPodIds: input.authorizedPodIds,
      knownLtx23ReadyPodIds,
      comfyBaseUrlOverride: input.comfyBaseUrlOverride,
    })
    if (!preflight.comfyDirectUrlAvailable && !preflight.pod) {
      const msg = preflight.error || 'Nenhum Pod RunPod ou endpoint ComfyUI acessível para Lipsync.'
      await jobManager.failJob({ jobId: asyncJob.jobId, errorCode: 'COMFY_RUNPOD_UNAVAILABLE', errorMessage: msg })
      return {
        status: 'fatal_error',
        requestId: input.requestId,
        jobId: asyncJob.jobId,
        error: { code: 'COMFY_RUNPOD_UNAVAILABLE', message: msg },
      }
    }

    const estimatedUsd =
      input.estimatedUsd ?? Math.max(0.25, Number(((preflight.pod?.costPerHr ?? 0.72) * 0.25).toFixed(4)))

    const reservation = await withSerializedDbMutation(() => {
      const status = aiStudioRepository.getApprovalStatus(input.approval.id)
      if (status === 'revoked' || status === 'expired') {
        return { ok: false as const, code: `AUTHORIZATION_${status.toUpperCase()}`, message: `Autorização ${status}.` }
      }
      const summary = aiStudioRepository.getApprovalLedgerSummary(input.approval.id)
      if (input.approval.maxComfyJobs != null && summary.totalComfyJobsCount + 1 > input.approval.maxComfyJobs) {
        return {
          ok: false as const,
          code: 'BUDGET_COMFY_JOBS_EXCEEDED',
          message: `Teto de jobs ComfyUI excedido (${summary.totalComfyJobsCount} + 1 > ${input.approval.maxComfyJobs}).`,
        }
      }
      if (
        input.approval.maxRunpodUsd != null &&
        summary.committedOrReservedUsd + estimatedUsd > input.approval.maxRunpodUsd
      ) {
        return {
          ok: false as const,
          code: 'BUDGET_USD_EXCEEDED',
          message: `Teto RunPod excedido (US$ ${summary.committedOrReservedUsd.toFixed(2)} + US$ ${estimatedUsd.toFixed(2)} > US$ ${input.approval.maxRunpodUsd.toFixed(2)}).`,
        }
      }
      const entry = aiStudioRepository.reserveCostLedgerEntry({
        ownerUserId: input.ownerUserId,
        projectId: input.projectId,
        runId: input.runId,
        approvalId: input.approval.id,
        requestId: input.requestId,
        toolName: 'comfy_generate_lipsync',
        sceneNumber: input.sceneNumber,
        referenceId: input.sceneId,
        comfyJobsCount: 1,
        isMock: false,
        reservedCredits: 0,
        reservedUsd: estimatedUsd,
        initialStatus: 'reserved',
        metadata: {
          profileId: profile.profileId,
          podId: preflight.pod?.id ?? null,
          candidateCount: 1 + (preflight.fallbackPods?.length ?? 0),
          durationSec,
        },
      })
      return { ok: true as const, entry, priorCommittedUsd: summary.committedOrReservedUsd }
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

    const maxRunpodUsd = input.approval.maxRunpodUsd ?? 3.0
    const priorCommittedUsd = reservation.priorCommittedUsd
    let startedPodId: string | null = null
    let dispatchedPromptId: string | null = null
    let comfyUrl = input.comfyBaseUrlOverride?.trim() || preflight.pod?.comfyUrl || ''
    let cleanupUploadPath: string | null = null
    let accruedUsdAcrossAttempts = 0
    const attemptHistory: PodAttemptRecord[] = []
    let selectedPod: NonNullable<typeof preflight.pod> | null = preflight.pod
    let provisioningReport: Ltx23ProvisioningResult | null = null

    try {
      const waitForComfyReady = async (targetUrl: string, podLabel: string, timeoutMs: number): Promise<void> => {
        const probeClient =
          this.deps.createComfyClient?.(targetUrl, this.resolveComfyAuthToken()) ??
          new ComfyClient(targetUrl, { authToken: this.resolveComfyAuthToken() })
        const readyDeadline = Date.now() + timeoutMs
        let comfyUp = false
        let waitTick = 0
        while (Date.now() < readyDeadline) {
          waitTick += 1
          try {
            await probeClient.systemStatsRaw()
            comfyUp = true
            break
          } catch (probeErr) {
            if (!(probeErr instanceof ComfyUnreachableError)) {
              throw probeErr
            }
            if (waitTick % 3 === 1) {
              await jobManager.recordCheckpoint({
                jobId: asyncJob.jobId,
                status: 'running',
                progressPercent: Math.min(25, 16 + Math.floor(waitTick / 2)),
                stageLabel: `Aguardando ComfyUI responder em ${podLabel} (${waitTick * 4}s)`,
                checkpoint: 'waiting_comfy_ready',
              })
            }
            await new Promise((r) => setTimeout(r, this.deps.bootPollIntervalMs ?? 4_000))
          }
        }
        if (!comfyUp) {
          throw new Error(`ComfyUI em ${targetUrl} não ficou pronto dentro do prazo limite.`)
        }
      }

      if (!input.comfyBaseUrlOverride && preflight.pod) {
        const apiKey = this.resolveApiKey()
        const rp = this.deps.createRunpodClient?.(apiKey) ?? new RunpodClientV2({ apiKey })
        const candidates = [preflight.pod, ...(preflight.fallbackPods ?? [])]
        let readyCandidate: NonNullable<typeof preflight.pod> | null = null
        let lastFailureMessage = 'Nenhum Pod compatível disponível para executar o workflow LTX-2.3.'

        for (let idx = 0; idx < candidates.length; idx += 1) {
          const candidate = candidates[idx]!
          const remainingUsd = Number((maxRunpodUsd - priorCommittedUsd - accruedUsdAcrossAttempts).toFixed(4))
          if (remainingUsd < 0.15) {
            lastFailureMessage = `Teto cumulativo RunPod atingido (US$ ${(priorCommittedUsd + accruedUsdAcrossAttempts).toFixed(2)} / US$ ${maxRunpodUsd.toFixed(2)}).`
            break
          }

          const candStatusUpper = String(candidate.status ?? '').toUpperCase()
          const candNeedsStart = candStatusUpper !== 'RUNNING'
          let startedThisCandidate = false

          if (candNeedsStart) {
            await jobManager.recordCheckpoint({
              jobId: asyncJob.jobId,
              status: 'running',
              progressPercent: 15,
              stageLabel: `Iniciando Pod ${idx + 1}/${candidates.length}: ${candidate.name} (${candidate.gpuType ?? 'GPU'})`,
              checkpoint: 'starting_runpod_pod',
            })
            try {
              await rp.startPod(candidate.id)
              startedThisCandidate = true
              startedPodId = candidate.id
              watchdog.registerPod({
                podId: candidate.id,
                podName: candidate.name,
                startedByPilot: true,
                costPerHr: candidate.costPerHr ?? 1.09,
                maxUsd: Math.max(0.25, remainingUsd),
                client: rp,
              })
            } catch (startErr) {
              const msg = startErr instanceof Error ? startErr.message : String(startErr)
              lastFailureMessage = msg
              const isHostCapacity = /sem capacidade|free gpu|400|indisponível/i.test(msg)
              attemptHistory.push({
                podId: candidate.id,
                podName: candidate.name,
                gpuType: candidate.gpuType,
                vramGb: candidate.vramGb ?? null,
                costPerHr: candidate.costPerHr,
                outcome: isHostCapacity ? 'host_unavailable' : 'error',
                detail: msg,
                accruedUsd: 0,
                stopVerified: null,
              })
              if (!isHostCapacity) throw startErr
              const nextCand = candidates[idx + 1]
              if (nextCand) {
                await jobManager.recordCheckpoint({
                  jobId: asyncJob.jobId,
                  status: 'running',
                  progressPercent: 15,
                  stageLabel: `Host indisponível em ${candidate.name}; tentando alternativa ${nextCand.name} (${nextCand.gpuType ?? 'GPU'})`,
                  checkpoint: 'runpod_host_failover',
                })
              }
              continue
            }
          }

          // URL efêmera exclusiva deste job — NUNCA sobrescreve `sqliteComfyStore` (modo manual preservado!)
          const candidateUrl = candidate.comfyUrl || comfyRunpodProxyUrl(candidate.id)
          try {
            await waitForComfyReady(
              candidateUrl,
              `${candidate.name} (${candidate.gpuType ?? candidate.id})`,
              candNeedsStart ? 360_000 : 120_000,
            )

            const candidateClient =
              this.deps.createComfyClient?.(candidateUrl, this.resolveComfyAuthToken()) ??
              new ComfyClient(candidateUrl, { authToken: this.resolveComfyAuthToken() })

            if (profile.selection.preset === 'ltx-2.3' && !this.deps.skipProvisioning) {
              await jobManager.recordCheckpoint({
                jobId: asyncJob.jobId,
                status: 'running',
                progressPercent: 26,
                stageLabel: `Auditando modelos, espaço e custom nodes LTX-2.3 em ${candidate.name}`,
                checkpoint: 'inspecting_ltx23_pod',
              })
              const prov = await inspectAndProvisionLtx23Pod({
                baseUrl: candidateUrl,
                workflow: profile.template,
                client: candidateClient,
                hfToken: this.resolveHfToken(),
                fetchFn: this.deps.fetchFn,
                pollIntervalMs: this.deps.provisionPollIntervalMs,
                timeoutMs: this.deps.provisionTimeoutMs,
                checkBudgetOk: () => {
                  const activeLease = startedPodId
                    ? watchdog.listLeases().find((l) => l.podId === startedPodId)
                    : null
                  const projected =
                    priorCommittedUsd + accruedUsdAcrossAttempts + (activeLease?.estimatedUsdAccrued ?? 0)
                  if (projected >= maxRunpodUsd * 0.88) {
                    return {
                      ok: false,
                      message: `Teto financeiro preventivo atingido durante provisionamento (US$ ${projected.toFixed(2)} / US$ ${maxRunpodUsd.toFixed(2)}).`,
                    }
                  }
                  return { ok: true }
                },
                onProgress: async (u) => {
                  await jobManager.recordCheckpoint({
                    jobId: asyncJob.jobId,
                    status: 'running',
                    progressPercent: u.progressPercent,
                    stageLabel: `${u.stageLabel} [${candidate.name}]`,
                    checkpoint: 'provisioning_ltx23_models',
                  })
                },
              })

              writePodLtx23InventoryCacheEntry(projectRootDir, {
                podId: candidate.id,
                checkedAtIso: new Date().toISOString(),
                gpuName: prov.inventory.system.gpuName ?? candidate.gpuType,
                vramTotalGb: prov.inventory.system.vramTotalGb ?? candidate.vramGb ?? null,
                comfyuiVersion: prov.inventory.system.comfyuiVersion,
                nodesOk: prov.missingClassTypes.length === 0,
                missingClassTypes: prov.missingClassTypes,
                modelsPresentCount: prov.reusedModels.length + prov.downloadedModels.length,
                modelsRequiredCount: prov.inventory.models.length,
                allModelsReady: prov.ok && prov.missingModelsAfter.length === 0,
              })

              if (!prov.ok) {
                throw new Error(`[${prov.failureCode ?? 'PROVISION_FAILED'}] ${prov.message}`)
              }
              provisioningReport = prov
            }

            readyCandidate = candidate
            selectedPod = candidate
            comfyUrl = candidateUrl
            break
          } catch (candErr) {
            const msg = candErr instanceof Error ? candErr.message : String(candErr)
            lastFailureMessage = msg
            let stoppedAccrued = 0
            let stopVerified: boolean | null = null
            if (startedThisCandidate && startedPodId) {
              const stopLease = await watchdog
                .stopPilotPod(startedPodId, `lipsync_${input.sceneId}_fallback_stop`)
                .catch(() => null)
              stoppedAccrued = stopLease?.estimatedUsdAccrued ?? 0
              stopVerified = stopLease?.stopVerified ?? false
              accruedUsdAcrossAttempts = Number((accruedUsdAcrossAttempts + stoppedAccrued).toFixed(4))
              startedPodId = null
            }
            attemptHistory.push({
              podId: candidate.id,
              podName: candidate.name,
              gpuType: candidate.gpuType,
              vramGb: candidate.vramGb ?? null,
              costPerHr: candidate.costPerHr,
              outcome: msg.includes('não ficou pronto') ? 'comfy_boot_timeout' : 'provisioning_failed',
              detail: msg,
              accruedUsd: stoppedAccrued,
              stopVerified,
            })
            if (msg.includes('BUDGET_LIMIT_DURING_PROVISIONING')) {
              throw new Error(msg)
            }
            const nextCand = candidates[idx + 1]
            if (nextCand) {
              await jobManager.recordCheckpoint({
                jobId: asyncJob.jobId,
                status: 'running',
                progressPercent: 18,
                stageLabel: `Pod ${candidate.name} indisponível para LTX-2.3 (desligado); tentando ${nextCand.name}`,
                checkpoint: 'runpod_pod_failover',
              })
            }
          }
        }

        if (!readyCandidate) {
          throw new Error(
            `Nenhum Pod RunPod autorizado conseguiu preparar o workflow LTX-2.3 (${attemptHistory.length} tentativa(s)): ${lastFailureMessage}`,
          )
        }
      } else if (comfyUrl) {
        const directClient =
          this.deps.createComfyClient?.(comfyUrl, this.resolveComfyAuthToken()) ??
          new ComfyClient(comfyUrl, { authToken: this.resolveComfyAuthToken() })
        if (profile.selection.preset === 'ltx-2.3' && !this.deps.skipProvisioning) {
          const prov = await inspectAndProvisionLtx23Pod({
            baseUrl: comfyUrl,
            workflow: profile.template,
            client: directClient,
            hfToken: this.resolveHfToken(),
            fetchFn: this.deps.fetchFn,
            pollIntervalMs: this.deps.provisionPollIntervalMs,
            timeoutMs: this.deps.provisionTimeoutMs,
          })
          if (!prov.ok) {
            throw new Error(`[${prov.failureCode ?? 'PROVISION_FAILED'}] ${prov.message}`)
          }
          provisioningReport = prov
        }
      }

      const client =
        this.deps.createComfyClient?.(comfyUrl, this.resolveComfyAuthToken()) ??
        new ComfyClient(comfyUrl, { authToken: this.resolveComfyAuthToken() })

      await jobManager.recordCheckpoint({
        jobId: asyncJob.jobId,
        status: 'running',
        progressPercent: 35,
        stageLabel: `Enviando imagem e áudio (${input.sceneId})`,
        checkpoint: 'uploading_inputs',
      })
      const preparedImg = await prepareComfyUploadImage(input.imagePath)
      cleanupUploadPath = preparedImg.cleanupPath
      const uploadedImgName = await client.upload(preparedImg.uploadPath, uploadImgName)
      const uploadedAudName = await client.upload(input.audioPath, uploadAudName)

      const finalSceneInput = {
        ...sceneInput,
        imageName: uploadedImgName,
        audioName: uploadedAudName,
      }
      const finalFixedCheck = verifyWorkflowCompilationPreservesFixedParameters(profile, finalSceneInput)
      if (!finalFixedCheck.fixedParametersPreserved) {
        throw new Error(
          `Compilação alterou campos não permitidos: ${finalFixedCheck.unexpectedChangedFieldPaths.join(', ')}`,
        )
      }
      const finalCompiled = buildComfySceneWorkflow(profile.template, profile.mapping, finalSceneInput)

      const promptId = await client.queuePrompt(finalCompiled, `atlas-ai-studio-${input.runId}`)
      dispatchedPromptId = promptId
      await jobManager.recordCheckpoint({
        jobId: asyncJob.jobId,
        status: 'awaiting_provider',
        progressPercent: 50,
        stageLabel: `Gerando Lipsync no ComfyUI (${promptId.slice(0, 8)})`,
        checkpoint: 'polling_comfy',
        providerJobId: promptId,
      })
      await withSerializedDbMutation(() => {
        aiStudioRepository.updateCostLedgerEntryStatus({
          requestId: input.requestId,
          status: 'reserved',
          providerJobId: promptId,
        })
      })

      const pollDeadline = Date.now() + 720_000
      let outputFile = null as ReturnType<typeof pickComfyVideoOutput>
      let pollTick = 0
      let consecutivePollErrors = 0
      while (Date.now() < pollDeadline) {
        pollTick += 1
        let entry = null as Awaited<ReturnType<ComfyClient['history']>>
        try {
          entry = await client.history(promptId)
          consecutivePollErrors = 0
        } catch (pollErr) {
          if (pollErr instanceof ComfyUnreachableError && consecutivePollErrors < 15) {
            consecutivePollErrors += 1
            await jobManager.recordCheckpoint({
              jobId: asyncJob.jobId,
              status: 'awaiting_provider',
              progressPercent: Math.min(82, 50 + Math.floor(pollTick / 2)),
              stageLabel: `Reconectando ao ComfyUI para ${input.sceneId} (tentativa ${consecutivePollErrors}/15)`,
              checkpoint: 'polling_comfy_retry',
              providerJobId: promptId,
            })
            await new Promise((r) => setTimeout(r, this.deps.pollIntervalMs ?? 3_000))
            continue
          }
          throw pollErr
        }
        if (entry) {
          if (entry.status?.status_str === 'error') {
            throw new Error(comfyExecutionError(entry))
          }
          outputFile = pickComfyVideoOutput(entry.outputs, profile.mapping.saveNode)
          if (outputFile) break
        }
        if (pollTick % 5 === 0) {
          await jobManager.recordCheckpoint({
            jobId: asyncJob.jobId,
            status: 'awaiting_provider',
            progressPercent: Math.min(82, 50 + Math.floor(pollTick / 2)),
            stageLabel: `Renderizando Lipsync ${input.sceneId} no ComfyUI (${pollTick * 3}s)`,
            checkpoint: 'polling_comfy',
            providerJobId: promptId,
          })
        }
        await new Promise((r) => setTimeout(r, this.deps.pollIntervalMs ?? 3_000))
      }

      if (!outputFile) {
        throw new Error(`Tempo limite aguardando renderização ComfyUI para ${input.sceneId} (${promptId}).`)
      }

      await jobManager.recordCheckpoint({
        jobId: asyncJob.jobId,
        status: 'downloading',
        progressPercent: 85,
        stageLabel: `Baixando MP4 Lipsync ${input.sceneId}`,
        checkpoint: 'downloading_mp4',
      })
      const existingAssets = aiStudioRepository
        .listSceneAssetsByRun(input.runId, input.ownerUserId)
        .filter((a) => a.sceneNumber === input.sceneNumber && a.assetRole === 'lipsync_video')
      const nextVersion = existingAssets.reduce((m, a) => Math.max(m, a.version), 0) + 1
      const relPath = path.join('07_Videos', `${input.sceneId}_lipsync_v${nextVersion}.mp4`)
      const targetPath = resolveSafeProjectPath(projectRootDir, relPath)
      fs.mkdirSync(path.dirname(targetPath), { recursive: true })
      let absPath = targetPath
      for (let dlAttempt = 1; dlAttempt <= 3; dlAttempt += 1) {
        try {
          absPath = await client.download(outputFile, targetPath)
          break
        } catch (dlErr) {
          if (dlErr instanceof ComfyUnreachableError && dlAttempt < 3) {
            await new Promise((r) => setTimeout(r, 3_000))
            continue
          }
          throw dlErr
        }
      }

      await trimVideoToExactDuration(absPath, input.audioDurationSec).catch(() => undefined)

      const buf = fs.readFileSync(absPath)
      const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
      const probe = await probeVideo(absPath).catch(() => null)

      let podStopReport: ReturnType<RunpodPilotWatchdog['listLeases']>[number] | null = null
      if (startedPodId && !input.keepPodAliveForBatch) {
        await jobManager.recordCheckpoint({
          jobId: asyncJob.jobId,
          status: 'running',
          progressPercent: 94,
          stageLabel: `Desligando Pod RunPod (${startedPodId}) e confirmando parada`,
          checkpoint: 'stopping_runpod_pod',
        })
        podStopReport = await watchdog.stopPilotPod(startedPodId, `lipsync_${input.sceneId}_finished`)
        startedPodId = null
      }

      const leaseSnapshot =
        podStopReport ??
        (startedPodId ? watchdog.listLeases().find((l) => l.podId === startedPodId) ?? null : null)
      const activePodUsd = leaseSnapshot ? leaseSnapshot.estimatedUsdAccrued : 0
      const actualUsd = Number(
        (accruedUsdAcrossAttempts + (activePodUsd > 0 ? activePodUsd : accruedUsdAcrossAttempts > 0 ? 0 : estimatedUsd)).toFixed(4),
      )

      if (selectedPod) {
        attemptHistory.push({
          podId: selectedPod.id,
          podName: selectedPod.name,
          gpuType: selectedPod.gpuType,
          vramGb: selectedPod.vramGb ?? null,
          costPerHr: selectedPod.costPerHr,
          outcome: 'succeeded',
          detail: provisioningReport?.message || 'Workflow LTX-2.3 concluído com sucesso.',
          accruedUsd: activePodUsd,
          stopVerified: podStopReport?.stopVerified ?? null,
        })
      }

      const savedAsset = await withSerializedDbMutation(() => {
        aiStudioRepository.updateCostLedgerEntryStatus({
          requestId: input.requestId,
          status: 'committed',
          actualCredits: 0,
          actualUsd,
          comfyJobsCount: 1,
          providerJobId: promptId,
          metadataPatch: {
            sha256,
            probe,
            profileId: profile.profileId,
            selectedPod,
            jobComfyUrl: comfyUrl,
            attemptHistory,
            provisioningReport: provisioningReport
              ? {
                  reusedModels: provisioningReport.reusedModels,
                  downloadedModels: provisioningReport.downloadedModels,
                  diskSpace: provisioningReport.diskSpace,
                  system: provisioningReport.inventory.system,
                }
              : null,
            podStopReport,
          },
        })
        return aiStudioRepository.saveSceneAsset({
          ownerUserId: input.ownerUserId,
          projectId: input.projectId,
          runId: input.runId,
          sceneNumber: input.sceneNumber,
          sceneId: input.sceneId,
          assetRole: 'lipsync_video',
          version: nextVersion,
          localPath: absPath,
          relativePath: toProjectRelativePath(projectRootDir, absPath),
          sha256,
          fileSize: buf.length,
          mimeType: 'video/mp4',
          width: probe?.width ?? null,
          height: probe?.height ?? null,
          durationSec: probe?.duration ?? input.audioDurationSec,
          fps: probe?.fps ?? 24,
          provider: 'comfyui_runpod',
          modelUsed: profile.profileId,
          externalJobId: promptId,
          promptUsed: input.prompt,
          creditsUsed: 0,
          usdUsed: actualUsd,
          sourceOrigins: [
            { role: 'initial_frame', localPath: input.imagePath },
            { role: 'generation_audio_wav', localPath: input.audioPath, durationSec: input.audioDurationSec },
          ],
          qcReport: {
            technicalProbe: probe,
            lipSyncEvaluation: 'pending_human_and_multimodal_review',
            workflowProfileId: profile.profileId,
            selectedPodId: selectedPod?.id ?? null,
            selectedGpuType: selectedPod?.gpuType ?? null,
            podStopVerified: podStopReport?.stopVerified ?? null,
          },
          approvalStatus: 'pending',
          pilotQcAccepted: false,
          lockedByHuman: false,
        })
      })

      writeAtomicJsonArtifact(
        projectRootDir,
        '10_Controle',
        `lipsync-${input.sceneId}-v${nextVersion}-meta.json`,
        {
          asset: savedAsset,
          probe,
          workflowProfile: profile.profileId,
          selectedPod,
          jobComfyUrl: comfyUrl,
          attemptHistory,
          provisioningReport,
          podStopReport,
          estimatedUsdAccrued: actualUsd,
        },
      )

      await jobManager.completeJob({
        jobId: asyncJob.jobId,
        providerJobId: promptId,
        result: {
          assetId: savedAsset.id,
          localPath: savedAsset.localPath,
          sha256,
          durationSec: savedAsset.durationSec,
          actualUsd,
          selectedPodId: selectedPod?.id ?? null,
          selectedGpuType: selectedPod?.gpuType ?? null,
          podStopVerified: podStopReport?.stopVerified ?? null,
        },
      })

      return {
        status: 'ok',
        requestId: input.requestId,
        jobId: asyncJob.jobId,
        cost: { estimatedUsd, confirmedUsd: actualUsd, mock: false },
        data: {
          asset: savedAsset,
          probe,
          selectedPod,
          attemptHistory,
          provisioningReport,
          podStopReport,
        },
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      let activeStopReport: ReturnType<RunpodPilotWatchdog['listLeases']>[number] | null = null
      if (startedPodId && !input.keepPodAliveForBatch) {
        activeStopReport = await watchdog
          .stopPilotPod(startedPodId, `lipsync_${input.sceneId}_error_stop`)
          .catch(() => null)
        accruedUsdAcrossAttempts = Number(
          (accruedUsdAcrossAttempts + (activeStopReport?.estimatedUsdAccrued ?? 0)).toFixed(4),
        )
        startedPodId = null
      }
      const noProviderBillableDispatch = accruedUsdAcrossAttempts === 0 && !dispatchedPromptId
      await withSerializedDbMutation(() => {
        if (noProviderBillableDispatch) {
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: input.requestId,
            status: 'released',
            actualCredits: 0,
            actualUsd: 0,
            comfyJobsCount: 0,
            errorCode: 'COMFY_LIPSYNC_FAILED',
            metadataPatch: { error: msg, releasedBeforeStart: true, attemptHistory },
          })
        } else if (!dispatchedPromptId) {
          // Pod chegou a iniciar/inspecionar, mas foi desligado antes de enviar geração ao ComfyUI:
          // registra o custo real honesto de inicialização/download sem consumir cota de job ComfyUI.
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: input.requestId,
            status: 'committed',
            actualCredits: 0,
            actualUsd: accruedUsdAcrossAttempts,
            comfyJobsCount: 0,
            errorCode: 'COMFY_LIPSYNC_FAILED',
            metadataPatch: { error: msg, attemptHistory, activeStopReport },
          })
        } else {
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: input.requestId,
            status: 'uncertain_needs_reconciliation',
            actualUsd: accruedUsdAcrossAttempts,
            errorCode: 'COMFY_LIPSYNC_FAILED',
            metadataPatch: { error: msg, attemptHistory, activeStopReport },
          })
        }
      })
      await jobManager.failJob({ jobId: asyncJob.jobId, errorCode: 'COMFY_LIPSYNC_FAILED', errorMessage: msg })
      return {
        status: 'retryable_error',
        requestId: input.requestId,
        jobId: asyncJob.jobId,
        error: { code: 'COMFY_LIPSYNC_FAILED', message: msg },
      }
    } finally {
      if (cleanupUploadPath) {
        try {
          fs.rmSync(cleanupUploadPath, { force: true })
        } catch {
          /* ignore */
        }
      }
      if (startedPodId && !input.keepPodAliveForBatch) {
        await watchdog.stopPilotPod(startedPodId, `lipsync_${input.sceneId}_finished`).catch(() => undefined)
      }
    }
  }
}

export const defaultComfyLipsyncService = new ComfyLipsyncExecutionService()
