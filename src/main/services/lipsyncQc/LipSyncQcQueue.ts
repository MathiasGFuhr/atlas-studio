import fs from 'node:fs'
import path from 'node:path'
import {
  classifyLipSyncMeasurement,
  lipSyncQcCacheKey,
  lipSyncQcProfileForModel,
  type LipSyncQcCalibrationProfile,
  type LipSyncQcEvaluation,
  type LipSyncQcMode,
  type LipSyncWorkerOutput,
} from '../../../shared/aiStudio/lipSyncQc'
import { logger } from '../logging/logger'
import { runLipSyncWorker, sha256File, type LipSyncWorkerRunner } from './lipSyncQcRuntime'

/**
 * Fila independente do Atlas LipSync QC.
 *
 * - Uma avaliação por vez, na CPU local, em prioridade baixa: não bloqueia Flow, análise musical, referências,
 *   exportação nem outros projetos, e nunca segura a sessão de GPU (é enfileirada depois do download).
 * - Persistida em disco: jobs pendentes voltam após reinicialização.
 * - Sem duplicatas: um job por `assetId`; resultado reaproveitado quando hash do vídeo + hash do áudio +
 *   versão do avaliador + perfil de calibração são iguais.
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
  /** Modelo que gerou o vídeo (ex.: 'ltx-2.5', 'ltx-2.3'); decide se o perfil calibrado se aplica. */
  videoModel?: string | null
  enqueuedAtIso: string
  attempts: number
}

export type LipSyncQcJobInput = Omit<LipSyncQcJob, 'jobId' | 'enqueuedAtIso' | 'attempts'>

export interface LipSyncQcQueueOptions {
  stateDir: string
  profile: LipSyncQcCalibrationProfile
  mode: LipSyncQcMode
  runner?: LipSyncWorkerRunner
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
  private readonly maxAttempts: number

  constructor(private readonly opts: LipSyncQcQueueOptions) {
    this.queueFile = path.join(opts.stateDir, 'queue.json')
    this.cacheDir = path.join(opts.stateDir, 'cache')
    this.workDir = path.join(opts.stateDir, 'work')
    this.runner = opts.runner ?? runLipSyncWorker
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
    if (this.running?.assetId === input.assetId || this.jobs.some((j) => j.assetId === input.assetId)) return false
    const job: LipSyncQcJob = {
      ...input,
      jobId: `lsqc_${input.assetId}`,
      enqueuedAtIso: (this.opts.now?.() ?? new Date()).toISOString(),
      attempts: 0,
    }
    this.jobs.push(job)
    this.persist()
    void Promise.resolve(this.opts.onStateChange?.(job, 'queued')).catch(() => undefined)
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
    while (this.jobs.length > 0) {
      const job = this.jobs[0]!
      this.running = job
      try {
        await Promise.resolve(this.opts.onStateChange?.(job, 'running')).catch(() => undefined)
        const evaluation = await this.evaluate(job)
        if (evaluation.status === 'evaluator_failed' && job.attempts + 1 < this.maxAttempts) {
          job.attempts += 1
          this.jobs.push(this.jobs.shift()!)
          this.persist()
          continue
        }
        await this.opts.onResult(job, evaluation)
      } catch (err) {
        logger.warn('lipsync_qc.job_failed', { assetId: job.assetId, error: err instanceof Error ? err.message : String(err) })
      } finally {
        this.running = null
      }
      this.jobs = this.jobs.filter((j) => j.jobId !== job.jobId)
      this.persist()
    }
  }

  private async evaluate(job: LipSyncQcJob): Promise<LipSyncQcEvaluation> {
    const nowIso = (this.opts.now?.() ?? new Date()).toISOString()
    const profile = lipSyncQcProfileForModel(this.opts.profile, job.videoModel)
    let videoSha: string
    let audioSha: string
    try {
      ;[videoSha, audioSha] = await Promise.all([sha256File(job.videoPath), sha256File(job.referenceAudioPath)])
    } catch (err) {
      const output: LipSyncWorkerOutput = {
        schemaVersion: 1,
        workerVersion: 'atlas-lipsync-qc-worker/unknown',
        status: 'evaluator_failed',
        error: `Arquivo de entrada inacessível: ${err instanceof Error ? err.message : String(err)}`,
      }
      return classifyLipSyncMeasurement({ output, profile, mode: this.opts.mode, nowIso })
    }
    const cached = this.readCache(videoSha, audioSha)
    if (cached) return classifyLipSyncMeasurement({ output: cached, profile, mode: this.opts.mode, nowIso })
    const output = await this.runner(
      {
        videoPath: job.videoPath,
        referenceAudioPath: job.referenceAudioPath,
        referenceAudioOffsetSec: job.referenceAudioOffsetSec,
        evidenceDir: path.join(this.workDir, 'evidence', job.assetId),
      },
      { workDir: this.workDir },
    )
    if (output.status === 'measured') this.writeCache(output)
    return classifyLipSyncMeasurement({ output, profile, mode: this.opts.mode, nowIso })
  }

  private cacheFile(videoSha: string, audioSha: string): string {
    return path.join(this.cacheDir, `${videoSha.slice(0, 32)}_${audioSha.slice(0, 32)}.json`)
  }

  private readCache(videoSha: string, audioSha: string): LipSyncWorkerOutput | null {
    try {
      const file = this.cacheFile(videoSha, audioSha)
      if (!fs.existsSync(file)) return null
      const out = JSON.parse(fs.readFileSync(file, 'utf8')) as LipSyncWorkerOutput
      if (out.status !== 'measured' || out.inputs?.videoSha256 !== videoSha || out.inputs.referenceAudioSha256 !== audioSha) return null
      return out
    } catch {
      return null
    }
  }

  private writeCache(output: LipSyncWorkerOutput): void {
    if (!output.inputs) return
    try {
      fs.writeFileSync(this.cacheFile(output.inputs.videoSha256, output.inputs.referenceAudioSha256), JSON.stringify(output), 'utf8')
    } catch {
      /* cache é otimização */
    }
  }

  private load(): LipSyncQcJob[] {
    try {
      const data = JSON.parse(fs.readFileSync(this.queueFile, 'utf8')) as PersistedQueue
      return Array.isArray(data.jobs) ? data.jobs : []
    } catch {
      return []
    }
  }

  private persist(): void {
    try {
      fs.mkdirSync(path.dirname(this.queueFile), { recursive: true })
      const tmp = `${this.queueFile}.tmp`
      // O job em execução continua em `jobs[0]` até concluir: uma reinicialização no meio o retoma.
      fs.writeFileSync(tmp, JSON.stringify({ version: 1, jobs: this.jobs } satisfies PersistedQueue), 'utf8')
      fs.renameSync(tmp, this.queueFile)
    } catch (err) {
      logger.warn('lipsync_qc.persist_failed', { error: err instanceof Error ? err.message : String(err) })
    }
  }
}

export function cacheKeyForEvaluation(evaluation: LipSyncQcEvaluation): string | null {
  if (!evaluation.inputs) return null
  return lipSyncQcCacheKey({
    videoSha256: evaluation.inputs.videoSha256,
    referenceAudioSha256: evaluation.inputs.referenceAudioSha256,
    evaluatorVersion: evaluation.evaluatorVersion,
    profileId: evaluation.profileId,
  })
}
