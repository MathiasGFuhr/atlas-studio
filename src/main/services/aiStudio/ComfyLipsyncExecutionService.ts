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
import { summarizeV2Pod } from '../comfy/runpod/mapRunpodV2'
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
  createRunpodClient?: (apiKey: string) => RunpodClientV2
  createComfyClient?: (baseUrl: string, authToken?: string) => ComfyClient
  watchdog?: RunpodPilotWatchdog
  asyncJobManager?: AiStudioAsyncJobManager
  bootPollIntervalMs?: number
  pollIntervalMs?: number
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

  async preflightRunpodAndComfy(input?: {
    preferredPodId?: string
    comfyBaseUrlOverride?: string
  }): Promise<{
    runpodApiKeyAvailable: boolean
    comfyDirectUrlAvailable: boolean
    pod: {
      id: string
      name: string
      status: string
      gpuType: string | null
      costPerHr: number | null
      comfyUrl: string | null
    } | null
    fallbackPods?: Array<{
      id: string
      name: string
      status: string
      gpuType: string | null
      costPerHr: number | null
      comfyUrl: string | null
    }>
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
      const pods = await rp.listPods()
      const summarized = pods.map((p) => summarizeV2Pod(p))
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
      const preferred =
        (preferredId ? summarized.find((p) => p.id === preferredId) : null) ??
        summarized.find((p) => /ltx|rtx\s*pro\s*4500|blackwell|comfy/i.test(`${p.name} ${p.gpuType ?? ''}`)) ??
        summarized[0] ??
        null

      if (!preferred) {
        return {
          runpodApiKeyAvailable: true,
          comfyDirectUrlAvailable: false,
          pod: null,
          comfyReachable: false,
          error: 'Nenhum Pod RunPod encontrado na conta.',
        }
      }

      const comfyUrl = preferred.comfyProxyUrl || comfyRunpodProxyUrl(preferred.id)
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

      const fallbackPods: Array<{
        id: string
        name: string
        status: string
        gpuType: string | null
        costPerHr: number | null
        comfyUrl: string | null
      }> = summarized
        .filter(
          (p) =>
            p.id !== preferred.id &&
            p.hasComfyPort &&
            Boolean(preferred.gpuType) &&
            p.gpuType === preferred.gpuType,
        )
        .map((p) => ({
          id: p.id,
          name: p.name,
          status: p.status,
          gpuType: p.gpuType ?? null,
          costPerHr: p.costPerHr ?? null,
          comfyUrl: p.comfyProxyUrl || comfyRunpodProxyUrl(p.id),
        }))

      return {
        runpodApiKeyAvailable: true,
        comfyDirectUrlAvailable: comfyReachable,
        pod: {
          id: preferred.id,
          name: preferred.name,
          status: preferred.status,
          gpuType: preferred.gpuType ?? null,
          costPerHr: preferred.costPerHr ?? null,
          comfyUrl,
        },
        fallbackPods,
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

    const preflight = await this.preflightRunpodAndComfy({
      preferredPodId: input.preferredPodId,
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
      input.estimatedUsd ?? Math.max(0.25, Number(((preflight.pod?.costPerHr ?? 0.6) * 0.25).toFixed(4)))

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
        metadata: { profileId: profile.profileId, podId: preflight.pod?.id ?? null, durationSec },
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

    let startedPodId: string | null = null
    let dispatchedPromptId: string | null = null
    let comfyUrl = input.comfyBaseUrlOverride?.trim() || preflight.pod?.comfyUrl || ''
    let cleanupUploadPath: string | null = null

    try {
      const podStatusUpper = String(preflight.pod?.status ?? '').toUpperCase()
      const needsPodStart = Boolean(preflight.pod && podStatusUpper !== 'RUNNING' && !input.comfyBaseUrlOverride)
      let activePod = preflight.pod
      if (needsPodStart && preflight.pod) {
        const apiKey = this.resolveApiKey()
        const rp = this.deps.createRunpodClient?.(apiKey) ?? new RunpodClientV2({ apiKey })
        const candidates = [preflight.pod, ...(preflight.fallbackPods ?? [])]
        let lastStartErr: unknown = null
        let startedCandidate: typeof preflight.pod | null = null
        for (const candidate of candidates) {
          await jobManager.recordCheckpoint({
            jobId: asyncJob.jobId,
            status: 'running',
            progressPercent: 15,
            stageLabel: `Iniciando Pod RunPod (${candidate.name})`,
            checkpoint: 'starting_runpod_pod',
          })
          try {
            await rp.startPod(candidate.id)
            startedCandidate = candidate
            break
          } catch (startErr) {
            lastStartErr = startErr
            const msg = startErr instanceof Error ? startErr.message : String(startErr)
            const isHostCapacity = /sem capacidade|free gpu|400/i.test(msg)
            if (!isHostCapacity) throw startErr
          }
        }
        if (!startedCandidate) {
          throw lastStartErr instanceof Error
            ? lastStartErr
            : new Error('Nenhum Pod da mesma classe de GPU possui capacidade livre neste momento.')
        }
        activePod = startedCandidate
        startedPodId = activePod.id
        watchdog.registerPod({
          podId: activePod.id,
          podName: activePod.name,
          startedByPilot: true,
          costPerHr: activePod.costPerHr ?? 0.72,
          maxUsd: Math.max(0.5, input.approval.maxRunpodUsd ?? 3.0),
          client: rp,
        })
        comfyUrl = activePod.comfyUrl || comfyRunpodProxyUrl(activePod.id)
      }

      if ((needsPodStart || (activePod && !preflight.comfyReachable)) && comfyUrl) {
        const probeClient =
          this.deps.createComfyClient?.(comfyUrl, this.resolveComfyAuthToken()) ??
          new ComfyClient(comfyUrl, { authToken: this.resolveComfyAuthToken() })
        const readyDeadline = Date.now() + (needsPodStart ? 360_000 : 120_000)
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
                progressPercent: Math.min(30, 16 + waitTick),
                stageLabel: `Aguardando ComfyUI responder no pod ${activePod?.name ?? comfyUrl} (${waitTick * 4}s)`,
                checkpoint: 'waiting_comfy_ready',
              })
            }
            await new Promise((r) => setTimeout(r, this.deps.bootPollIntervalMs ?? 4_000))
          }
        }
        if (!comfyUp) {
          throw new Error(`ComfyUI em ${comfyUrl} não ficou pronto dentro do prazo limite.`)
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
      const projectRootDir = project.projectFolderPath
        ? path.resolve(project.projectFolderPath)
        : path.join(process.cwd(), 'workspace', 'projects', project.id)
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
      }

      const leaseSnapshot =
        podStopReport ??
        (startedPodId ? watchdog.listLeases().find((l) => l.podId === startedPodId) ?? null : null)
      const actualUsd = leaseSnapshot ? leaseSnapshot.estimatedUsdAccrued : estimatedUsd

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
          podStopVerified: podStopReport?.stopVerified ?? null,
        },
      })

      return {
        status: 'ok',
        requestId: input.requestId,
        jobId: asyncJob.jobId,
        cost: { estimatedUsd, confirmedUsd: actualUsd, mock: false },
        data: { asset: savedAsset, probe, startedPodId, podStopReport },
      }
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error)
      const noProviderBillableDispatch = !startedPodId && !dispatchedPromptId
      await withSerializedDbMutation(() => {
        aiStudioRepository.updateCostLedgerEntryStatus({
          requestId: input.requestId,
          status: noProviderBillableDispatch ? 'released' : 'uncertain_needs_reconciliation',
          ...(noProviderBillableDispatch ? { actualCredits: 0, actualUsd: 0, comfyJobsCount: 0 } : {}),
          errorCode: 'COMFY_LIPSYNC_FAILED',
          metadataPatch: { error: msg, releasedBeforeStart: noProviderBillableDispatch },
        })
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
