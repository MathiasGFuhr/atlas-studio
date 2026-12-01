import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  classifyLipSyncMeasurement,
  lipSyncQcProfileForModel,
  type LipSyncQcCalibrationProfile,
  type LipSyncQcEvaluation,
  type LipSyncQcMode,
  type LipSyncWorkerOutput,
} from '../../../shared/aiStudio/lipSyncQc'
import { logger } from '../logging/logger'
import {
  resolveLipSyncQcRuntime,
  runLipSyncWorker,
  sha256File,
  type LipSyncQcRuntime,
  type LipSyncWorkerRunner,
} from './lipSyncQcRuntime'

/**
 * Fila independente do Atlas LipSync QC.
 *
 * - Uma avaliação por vez, na CPU local, em prioridade baixa: não bloqueia Flow, análise musical, referências,
 *   exportação nem outros projetos, e nunca segura a sessão de GPU (é enfileirada depois do download).
 * - Persistida em disco: jobs pendentes voltam após reinicialização.
 * - Sem duplicatas: um job por `assetId`; cache distingue mídia, janela, perfil, worker e pesos.
 * - Resultado journalizado antes da gravação no banco. Uma falha de gravação deixa o job recuperável.
 * - Falha do avaliador tem no máximo `maxAttempts` tentativas; nunca entra em laço.
 */

export interface LipSyncQcJob {
  jobId: string
  projectId: string
  runId: string
  sceneId: string
  sceneNumber: number
  assetId: string
  assetVersion: number
  videoPath: string
  referenceAudioPath: string
  referenceAudioOffsetSec: number
  referenceAudioSha256?: string | null
  videoSha256?: string | null
  analysisStartSec?: number | null
  analysisEndSec?: number | null
  vocalStemPath?: string | null
  audioOverrideSource?: 'mix' | 'vocal'
  /** Modelo que gerou o vídeo (ex.: 'ltx-2.5', 'ltx-2.3'); decide se o perfil calibrado se aplica. */
  videoModel?: string | null
  enqueuedAtIso: string
  attempts: number
  pendingResult?: LipSyncQcEvaluation
}

export type LipSyncQcJobInput = Omit<LipSyncQcJob, 'jobId' | 'enqueuedAtIso' | 'attempts' | 'pendingResult'>

export interface LipSyncQcQueueOptions {
  stateDir: string
  profile: LipSyncQcCalibrationProfile
  mode: LipSyncQcMode
  runner?: LipSyncWorkerRunner
  resolveRuntime?: () => Promise<LipSyncQcRuntime>
  /** Identidade explícita de runner injetado. Sem identidade, o runner de teste não acessa cache. */
  runnerFingerprint?: string
  maxAttempts?: number
  onStateChange?: (job: LipSyncQcJob, state: 'queued' | 'running') => void | Promise<void>
  onResult: (job: LipSyncQcJob, evaluation: LipSyncQcEvaluation) => void | Promise<void>
  now?: () => Date
}

interface PersistedQueue {
  version: 1
  jobs: LipSyncQcJob[]
}

export class LipSyncQcQueue {
  private jobs: LipSyncQcJob[] = []
  private running: LipSyncQcJob | null = null
  private draining: Promise<void> | null = null
  private readonly queueFile: string
  private readonly cacheDir: string
  private readonly workDir: string
  private readonly runner: LipSyncWorkerRunner
  private readonly resolveRuntime?: () => Promise<LipSyncQcRuntime>
  private readonly maxAttempts: number

  constructor(private readonly opts: LipSyncQcQueueOptions) {
    this.queueFile = path.join(opts.stateDir, 'queue.json')
    this.cacheDir = path.join(opts.stateDir, 'cache')
    this.workDir = path.join(opts.stateDir, 'work')
    this.runner = opts.runner ?? runLipSyncWorker
    this.resolveRuntime = opts.resolveRuntime ?? (opts.runner ? undefined : resolveLipSyncQcRuntime)
    this.maxAttempts = Math.max(1, opts.maxAttempts ?? 2)
    fs.mkdirSync(this.cacheDir, { recursive: true })
    this.jobs = this.load()
  }

  get mode(): LipSyncQcMode {
    return this.opts.mode
  }

  snapshot(): { running: LipSyncQcJob | null; queued: LipSyncQcJob[] } {
    return { running: this.running, queued: [...this.jobs] }
  }

  /** Enfileira (idempotente por assetId). Devolve `false` se já estava na fila ou em execução. */
  enqueue(input: LipSyncQcJobInput): boolean {
    if (this.running?.assetId === input.assetId || this.jobs.some((j) => j.assetId === input.assetId)) {
      this.kick()
      return false
    }
    const job: LipSyncQcJob = {
      ...input,
      jobId: `lsqc_${input.assetId}`,
      enqueuedAtIso: (this.opts.now?.() ?? new Date()).toISOString(),
      attempts: 0,
    }
    this.commitJobs([...this.jobs, job])
    void Promise.resolve().then(() => this.opts.onStateChange?.(job, 'queued')).catch(() => undefined)
    this.kick()
    return true
  }

  /** Retoma os jobs persistidos (chamado na inicialização). */
  resume(): number {
    if (this.jobs.length > 0) this.kick()
    return this.jobs.length
  }

  /** Aguarda esvaziar (testes e encerramento). */
  async idle(): Promise<void> {
    while (this.draining) await this.draining
  }

  private kick(): void {
    if (this.draining) return
    this.draining = this.drain().finally(() => {
      this.draining = null
    })
  }

  private async drain(): Promise<void> {
    const deferred = new Set<string>()
    for (;;) {
      const job = this.jobs.find((candidate) => !deferred.has(candidate.jobId))
      if (!job) return
      this.running = job
      try {
        let evaluation = job.pendingResult
        if (!evaluation) {
          await Promise.resolve().then(() => this.opts.onStateChange?.(job, 'running')).catch(() => undefined)
          evaluation = await this.evaluate(job)
          if (evaluation.status === 'evaluator_failed' && job.attempts + 1 < this.maxAttempts) {
            this.commitJobs([...this.jobs.filter((j) => j.jobId !== job.jobId), { ...job, attempts: job.attempts + 1 }])
            continue
          }
          const withResult = { ...job, pendingResult: evaluation }
          this.commitJobs(this.jobs.map((j) => j.jobId === job.jobId ? withResult : j))
        }
        await this.opts.onResult(job, evaluation)
        this.commitJobs(this.jobs.filter((j) => j.jobId !== job.jobId))
      } catch (err) {
        logger.warn('lipsync_qc.job_failed', { assetId: job.assetId, error: err instanceof Error ? err.message : String(err) })
        // O próximo resume (boot, abertura do workspace ou novo job) tenta novamente. Outros takes continuam.
        deferred.add(job.jobId)
      } finally {
        this.running = null
      }
    }
  }

  private async evaluate(job: LipSyncQcJob): Promise<LipSyncQcEvaluation> {
    const nowIso = (this.opts.now?.() ?? new Date()).toISOString()
    const profile = lipSyncQcProfileForModel(this.opts.profile, job.videoModel)
    let runtime: LipSyncQcRuntime | undefined
    try {
      if (!Number.isFinite(job.referenceAudioOffsetSec) ||
          (job.analysisStartSec != null && (!Number.isFinite(job.analysisStartSec) || job.analysisStartSec < 0)) ||
          (job.analysisEndSec != null && (!Number.isFinite(job.analysisEndSec) || job.analysisEndSec <= (job.analysisStartSec ?? 0)))) {
        throw new Error('Offset ou janela de análise inválida.')
      }
      const [videoSha256, referenceAudioSha256, vocalStemSha256] = await Promise.all([
        sha256File(job.videoPath), sha256File(job.referenceAudioPath),
        job.vocalStemPath ? sha256File(job.vocalStemPath) : null,
      ])
      if (job.referenceAudioSha256 && job.referenceAudioSha256 !== referenceAudioSha256) throw new Error('O WAV diverge da origem registrada para esta versão.')
      if (job.videoSha256 && job.videoSha256 !== videoSha256) throw new Error('O vídeo diverge do hash registrado para esta versão.')
      runtime = await this.resolveRuntime?.()
      const fingerprint = runtime?.fingerprint ?? this.opts.runnerFingerprint
      const cacheKey = fingerprint ? crypto.createHash('sha256').update(JSON.stringify({
        cacheVersion: 2,
        fingerprint,
        videoSha256,
        referenceAudioSha256,
        vocalStemSha256,
        referenceAudioOffsetSec: job.referenceAudioOffsetSec,
        analysisStartSec: job.analysisStartSec ?? null,
        analysisEndSec: job.analysisEndSec ?? null,
        audioOverrideSource: job.audioOverrideSource ?? 'vocal',
        videoModel: job.videoModel ?? null,
        profile,
      })).digest('hex') : null
      const compatibleOutput = (output: LipSyncWorkerOutput) =>
        output.status === 'measured' &&
        output.schemaVersion === 1 && !!output.series && !!output.syncWindows && !!output.globalOffsetCurve &&
        output.inputs?.videoSha256 === videoSha256 &&
        output.inputs.referenceAudioSha256 === referenceAudioSha256 &&
        (output.inputs.vocalStemSha256 ?? null) === vocalStemSha256 &&
        output.inputs.referenceAudioOffsetSec === job.referenceAudioOffsetSec &&
        (!runtime || runtime.workerVersion === output.workerVersion)
      const cached = cacheKey ? this.readCache(cacheKey) : null
      const output = cached && compatibleOutput(cached) ? cached : await this.runner({
        videoPath: job.videoPath,
        referenceAudioPath: job.referenceAudioPath,
        referenceAudioOffsetSec: job.referenceAudioOffsetSec,
        analysisStartSec: job.analysisStartSec,
        analysisEndSec: job.analysisEndSec,
        vocalStemPath: job.vocalStemPath,
        audioOverrideSource: job.audioOverrideSource,
        evidenceDir: path.join(this.workDir, 'evidence', cacheKey ?? job.assetId),
      }, { workDir: this.workDir, runtime })
      if (output.status === 'measured') {
        if (!compatibleOutput(output)) throw new Error('A origem ou a versão informada pelo worker mudou durante a avaliação.')
        if (cacheKey && output !== cached) this.writeCache(cacheKey, output)
        output.inputs = { ...output.inputs!, videoPath: job.videoPath, referenceAudioPath: job.referenceAudioPath, vocalStemPath: job.vocalStemPath }
      }
      const evaluation = classifyLipSyncMeasurement({ output, profile, mode: this.opts.mode, nowIso })
      return { ...evaluation, cacheKey: output.status === 'measured' ? cacheKey : null }
    } catch (err) {
      const output: LipSyncWorkerOutput = {
        schemaVersion: 1,
        workerVersion: runtime?.workerVersion ?? 'atlas-lipsync-qc-worker/unknown',
        status: 'evaluator_failed',
        error: err instanceof Error ? err.message : String(err),
      }
      return classifyLipSyncMeasurement({ output, profile, mode: this.opts.mode, nowIso })
    }
  }

  private cacheFile(key: string): string {
    return path.join(this.cacheDir, `v2_${key}.json`)
  }

  private readCache(key: string): LipSyncWorkerOutput | null {
    try {
      return JSON.parse(fs.readFileSync(this.cacheFile(key), 'utf8')) as LipSyncWorkerOutput
    } catch {
      return null
    }
  }

  private writeCache(key: string, output: LipSyncWorkerOutput): void {
    try {
      this.writeAtomic(this.cacheFile(key), output)
    } catch {
      /* cache é otimização */
    }
  }

  private load(): LipSyncQcJob[] {
    if (!fs.existsSync(this.queueFile)) return []
    const data = JSON.parse(fs.readFileSync(this.queueFile, 'utf8')) as PersistedQueue
    if (data.version !== 1 || !Array.isArray(data.jobs)) throw new Error('Formato da fila LipSync QC desconhecido.')
    return data.jobs
  }

  private writeAtomic(filename: string, value: unknown): void {
    const tmp = `${filename}.tmp`
    const fd = fs.openSync(tmp, 'w')
    try {
      fs.writeFileSync(fd, JSON.stringify(value), 'utf8')
      fs.fsyncSync(fd)
    } finally {
      fs.closeSync(fd)
    }
    fs.renameSync(tmp, filename)
  }

  private commitJobs(jobs: LipSyncQcJob[]): void {
    this.writeAtomic(this.queueFile, { version: 1, jobs } satisfies PersistedQueue)
    this.jobs = jobs
  }
}

export function cacheKeyForEvaluation(evaluation: LipSyncQcEvaluation): string | null {
  return evaluation.cacheKey
}
