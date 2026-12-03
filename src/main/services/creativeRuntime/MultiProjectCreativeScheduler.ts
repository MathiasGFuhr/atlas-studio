/**
 * Fase 11 — Scheduler Multiprojeto & Autorrecuperação (Seção 28).
 *
 * - Suporta 10+ produções simultâneas independentes sem limite artificial de quantidade.
 * - Escalonamento dinâmico baseado em CPU, RAM livre, disco e carga ativa real.
 * - Compartilha ambientes/caches/modelos (`D:\AtlasStudio-CreativeRuntime`) enquanto isola
 *   sessões, workspaces, código criativo, arquivos temporários, jobs, timelines e permissões.
 * - Falha em uma composição de uma produção jamais interrompe outras produções.
 * - Recupera jobs interrompidos no boot de forma segura.
 */

import os from 'node:os'
import type { CreativeJobRecord } from '../../../shared/creativeRuntime/sandboxAndDeps'
import { CreativeRuntimeService, defaultCreativeRuntimeService } from './CreativeRuntimeService'
import { CreativeJobQueueService, defaultCreativeJobQueueService } from './CreativeJobQueueService'
import { resolveProductionCreativeWorkspace } from './runtimePaths'

export type CreativeWorkloadKind = 'light_io' | 'cpu_vision_render' | 'neural_onnx' | 'gpu_remote'

export interface DynamicConcurrencyBudget {
  cpuCores: number
  ramFreeGb: number
  maxConcurrentHeavyCpu: number
  maxConcurrentLightIo: number
  /** Sem teto artificial de produções simultâneas em andamento. */
  maxConcurrentProductions: 'unlimited'
  activeHeavyCount: number
  activeLightCount: number
  queuedCount: number
}

export interface ScheduledProductionTask<T> {
  projectId: string
  runId: string
  toolId: string
  label: string
  workload: CreativeWorkloadKind
  execute: (ctx: {
    jobId: string
    workspaceDir: string
    signal: AbortSignal
    reportProgress: (pct: number, stage: string) => void
  }) => Promise<{ result: T; outputSummary?: Record<string, unknown>; outputArtifactPaths?: string[] }>
}

export interface ScheduledProductionOutcome<T> {
  projectId: string
  runId: string
  ok: boolean
  job: CreativeJobRecord
  result: T | null
  workspaceDir: string
  error: string | null
}

export class MultiProjectCreativeScheduler {
  private activeHeavy = 0
  private activeLight = 0
  private readonly heavyWaiters: Array<() => void> = []
  private readonly lightWaiters: Array<() => void> = []
  private readonly activeByProduction = new Map<string, Set<string>>()

  constructor(
    private readonly runtimeService: CreativeRuntimeService = defaultCreativeRuntimeService,
    private readonly jobQueue: CreativeJobQueueService = defaultCreativeJobQueueService,
  ) {}

  /**
   * Calcula orçamento dinâmico baseado nos recursos reais do host (CPU/RAM),
   * sem jamais impor limite artificial no número total de produções simultâneas.
   */
  computeDynamicBudget(): DynamicConcurrencyBudget {
    const cpuCores = Math.max(1, os.cpus().length)
    const ramFreeGb = Math.round((os.freemem() / 1024 ** 3) * 100) / 100

    // Tarefas pesadas (ONNX/Chromium/FFmpeg) escalam com núcleos e RAM livre (mín. 1, máx. cpuCores)
    const byCpu = Math.max(1, Math.floor(cpuCores / 2))
    const byRam = ramFreeGb >= 6 ? cpuCores : ramFreeGb >= 3 ? 2 : 1
    const maxConcurrentHeavyCpu = Math.max(1, Math.min(byCpu, byRam, 6))
    const maxConcurrentLightIo = Math.max(4, cpuCores * 2)

    return {
      cpuCores,
      ramFreeGb,
      maxConcurrentHeavyCpu,
      maxConcurrentLightIo,
      maxConcurrentProductions: 'unlimited',
      activeHeavyCount: this.activeHeavy,
      activeLightCount: this.activeLight,
      queuedCount: this.heavyWaiters.length + this.lightWaiters.length,
    }
  }

  private async acquireSlot(workload: CreativeWorkloadKind): Promise<() => void> {
    const isHeavy = workload === 'cpu_vision_render' || workload === 'neural_onnx'
    const budget = this.computeDynamicBudget()

    if (isHeavy) {
      while (this.activeHeavy >= budget.maxConcurrentHeavyCpu) {
        await new Promise<void>((resolve) => this.heavyWaiters.push(resolve))
      }
      this.activeHeavy += 1
      return () => {
        this.activeHeavy = Math.max(0, this.activeHeavy - 1)
        const next = this.heavyWaiters.shift()
        next?.()
      }
    }

    while (this.activeLight >= budget.maxConcurrentLightIo) {
      await new Promise<void>((resolve) => this.lightWaiters.push(resolve))
    }
    this.activeLight += 1
    return () => {
      this.activeLight = Math.max(0, this.activeLight - 1)
      const next = this.lightWaiters.shift()
      next?.()
    }
  }

  /**
   * Executa uma tarefa criativa isolada de uma produção dentro do escalonador multiprojeto.
   * Nunca lança exceção capaz de derrubar outras produções; retorna `ScheduledProductionOutcome`.
   */
  async scheduleTask<T>(
    task: ScheduledProductionTask<T>,
    opts: { runtimeHomeOverride?: string | null } = {},
  ): Promise<ScheduledProductionOutcome<T>> {
    const paths = this.runtimeService.ensureLayout(opts.runtimeHomeOverride)
    const workspaceDir = resolveProductionCreativeWorkspace(paths, task.projectId, task.runId)
    const prodKey = `${task.projectId}::${task.runId}`

    const release = await this.acquireSlot(task.workload)
    let capturedResult: T | null = null

    try {
      const { job } = await this.jobQueue.runTrackedJob({
        projectId: task.projectId,
        runId: task.runId,
        toolId: task.toolId,
        label: task.label,
        inputSummary: { workload: task.workload, workspaceDir },
        runtimeHomeOverride: opts.runtimeHomeOverride,
        execute: async ({ jobId, signal, reportProgress }) => {
          const set = this.activeByProduction.get(prodKey) ?? new Set<string>()
          set.add(jobId)
          this.activeByProduction.set(prodKey, set)
          try {
            const out = await task.execute({ jobId, workspaceDir, signal, reportProgress })
            capturedResult = out.result
            return {
              outputSummary: out.outputSummary,
              outputArtifactPaths: out.outputArtifactPaths,
            }
          } finally {
            set.delete(jobId)
            if (set.size === 0) this.activeByProduction.delete(prodKey)
          }
        },
      })

      return {
        projectId: task.projectId,
        runId: task.runId,
        ok: job.status === 'completed',
        job,
        result: job.status === 'completed' ? capturedResult : null,
        workspaceDir,
        error: job.error,
      }
    } finally {
      release()
    }
  }

  cancelProductionTasks(projectId: string, runId: string, runtimeHomeOverride?: string | null): number {
    const prodKey = `${projectId}::${runId}`
    const jobIds = Array.from(this.activeByProduction.get(prodKey) ?? [])
    let cancelled = 0
    for (const id of jobIds) {
      if (this.jobQueue.cancelJob(id, runtimeHomeOverride)) cancelled += 1
    }
    return cancelled
  }

  recoverInterruptedOnBoot(runtimeHomeOverride?: string | null): CreativeJobRecord[] {
    return this.jobQueue.recoverInterruptedJobs(runtimeHomeOverride)
  }
}

export const defaultMultiProjectCreativeScheduler = new MultiProjectCreativeScheduler()
