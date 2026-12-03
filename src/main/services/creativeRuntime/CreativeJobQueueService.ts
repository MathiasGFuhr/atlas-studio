/**
 * Fila Persistente e Recuperável de Jobs Criativos (Fase 2 — Seções 22 e 28).
 *
 * Permite operações demoradas (renderizações, segmentação, profundidade, upscaling,
 * Blender) executarem em background sem bloquear a sessão de IA, com persistência
 * atômica em `jobs/<jobId>.json`, cancelamento via AbortController e recuperação no boot.
 */

import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { CreativeJobRecord, CreativeJobStatus } from '../../../shared/creativeRuntime/sandboxAndDeps'
import { CreativeRuntimeService, defaultCreativeRuntimeService } from './CreativeRuntimeService'
import { writeAtomicJsonFile } from './runtimePaths'

export class CreativeJobQueueService {
  private readonly controllers = new Map<string, AbortController>()

  constructor(private readonly runtimeService: CreativeRuntimeService = defaultCreativeRuntimeService) {}

  private jobFilePath(jobId: string, runtimeHomeOverride?: string | null): string {
    const paths = this.runtimeService.ensureLayout(runtimeHomeOverride)
    const safeId = jobId.replace(/[^a-zA-Z0-9_-]/g, '')
    return path.join(paths.jobsDir, `${safeId}.json`)
  }

  createJob(input: {
    projectId: string
    runId?: string | null
    toolId: string
    label: string
    inputSummary?: Record<string, unknown>
    cancellable?: boolean
    runtimeHomeOverride?: string | null
  }): CreativeJobRecord {
    const now = new Date().toISOString()
    const record: CreativeJobRecord = {
      jobId: `cjob_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
      projectId: input.projectId,
      runId: input.runId || 'default',
      toolId: input.toolId,
      label: input.label,
      status: 'queued',
      progressPercent: 0,
      stageLabel: 'Na fila',
      inputSummary: input.inputSummary ?? {},
      outputSummary: null,
      outputArtifactPaths: [],
      error: null,
      cancellable: input.cancellable !== false,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    }
    writeAtomicJsonFile(this.jobFilePath(record.jobId, input.runtimeHomeOverride), record)
    return record
  }

  getJob(jobId: string, runtimeHomeOverride?: string | null): CreativeJobRecord | null {
    const file = this.jobFilePath(jobId, runtimeHomeOverride)
    if (!fs.existsSync(file)) return null
    try {
      return JSON.parse(fs.readFileSync(file, 'utf8')) as CreativeJobRecord
    } catch {
      return null
    }
  }

  listJobs(opts: { projectId?: string; runId?: string; status?: CreativeJobStatus; runtimeHomeOverride?: string | null } = {}): CreativeJobRecord[] {
    const paths = this.runtimeService.ensureLayout(opts.runtimeHomeOverride)
    if (!fs.existsSync(paths.jobsDir)) return []
    const files = fs.readdirSync(paths.jobsDir).filter((f) => f.endsWith('.json'))
    const items: CreativeJobRecord[] = []
    for (const file of files) {
      try {
        const rec = JSON.parse(fs.readFileSync(path.join(paths.jobsDir, file), 'utf8')) as CreativeJobRecord
        if (opts.projectId && rec.projectId !== opts.projectId) continue
        if (opts.runId && rec.runId !== opts.runId) continue
        if (opts.status && rec.status !== opts.status) continue
        items.push(rec)
      } catch {
        /* ignora json malformado */
      }
    }
    return items.sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  }

  updateJob(
    jobId: string,
    patch: Partial<Omit<CreativeJobRecord, 'jobId' | 'createdAt'>>,
    runtimeHomeOverride?: string | null,
  ): CreativeJobRecord | null {
    const current = this.getJob(jobId, runtimeHomeOverride)
    if (!current) return null
    const next: CreativeJobRecord = {
      ...current,
      ...patch,
      updatedAt: new Date().toISOString(),
    }
    if (
      (next.status === 'completed' || next.status === 'failed' || next.status === 'cancelled') &&
      !next.completedAt
    ) {
      next.completedAt = next.updatedAt
    }
    writeAtomicJsonFile(this.jobFilePath(jobId, runtimeHomeOverride), next)
    return next
  }

  /** Executa uma tarefa assíncrona rastreada, isolando falhas para não derrubar outras produções. */
  async runTrackedJob<T extends { outputSummary?: Record<string, unknown>; outputArtifactPaths?: string[] }>(input: {
    projectId: string
    runId?: string | null
    toolId: string
    label: string
    inputSummary?: Record<string, unknown>
    runtimeHomeOverride?: string | null
    execute: (ctx: {
      jobId: string
      signal: AbortSignal
      reportProgress: (percent: number, stageLabel: string) => void
    }) => Promise<T>
  }): Promise<{ job: CreativeJobRecord; result: T | null }> {
    const created = this.createJob({
      projectId: input.projectId,
      runId: input.runId,
      toolId: input.toolId,
      label: input.label,
      inputSummary: input.inputSummary,
      runtimeHomeOverride: input.runtimeHomeOverride,
    })

    const controller = new AbortController()
    this.controllers.set(created.jobId, controller)
    this.updateJob(
      created.jobId,
      { status: 'running', progressPercent: 5, stageLabel: 'Iniciando execução' },
      input.runtimeHomeOverride,
    )

    try {
      const result = await input.execute({
        jobId: created.jobId,
        signal: controller.signal,
        reportProgress: (percent, stageLabel) => {
          this.updateJob(
            created.jobId,
            {
              progressPercent: Math.max(0, Math.min(99, Math.round(percent))),
              stageLabel,
            },
            input.runtimeHomeOverride,
          )
        },
      })

      if (controller.signal.aborted) {
        const cancelled = this.updateJob(
          created.jobId,
          { status: 'cancelled', stageLabel: 'Cancelado pelo usuário ou agente' },
          input.runtimeHomeOverride,
        )!
        return { job: cancelled, result: null }
      }

      const completed = this.updateJob(
        created.jobId,
        {
          status: 'completed',
          progressPercent: 100,
          stageLabel: 'Concluído',
          outputSummary: result.outputSummary ?? {},
          outputArtifactPaths: result.outputArtifactPaths ?? [],
        },
        input.runtimeHomeOverride,
      )!
      return { job: completed, result }
    } catch (error) {
      const isCancelled = controller.signal.aborted
      const failed = this.updateJob(
        created.jobId,
        {
          status: isCancelled ? 'cancelled' : 'failed',
          stageLabel: isCancelled ? 'Cancelado' : 'Falhou',
          error: isCancelled ? null : error instanceof Error ? error.message : String(error),
        },
        input.runtimeHomeOverride,
      )!
      return { job: failed, result: null }
    } finally {
      this.controllers.delete(created.jobId)
    }
  }

  cancelJob(jobId: string, runtimeHomeOverride?: string | null): boolean {
    const controller = this.controllers.get(jobId)
    if (controller) {
      controller.abort()
      this.updateJob(
        jobId,
        { status: 'cancelled', stageLabel: 'Cancelamento solicitado' },
        runtimeHomeOverride,
      )
      return true
    }
    const existing = this.getJob(jobId, runtimeHomeOverride)
    if (existing && (existing.status === 'queued' || existing.status === 'running')) {
      this.updateJob(
        jobId,
        { status: 'cancelled', stageLabel: 'Cancelado' },
        runtimeHomeOverride,
      )
      return true
    }
    return false
  }

  /** Marca jobs órfãos de sessões encerradas abruptamente como `interrupted` para autorrecuperação. */
  recoverInterruptedJobs(runtimeHomeOverride?: string | null): CreativeJobRecord[] {
    const all = this.listJobs({ runtimeHomeOverride })
    const recovered: CreativeJobRecord[] = []
    for (const job of all) {
      if ((job.status === 'running' || job.status === 'queued') && !this.controllers.has(job.jobId)) {
        const updated = this.updateJob(
          job.jobId,
          {
            status: 'interrupted',
            stageLabel: 'Interrompido por reinício — elegível para retomada',
            error: 'Processo encerrado antes da conclusão do job.',
          },
          runtimeHomeOverride,
        )
        if (updated) recovered.push(updated)
      }
    }
    return recovered
  }
}

export const defaultCreativeJobQueueService = new CreativeJobQueueService()
