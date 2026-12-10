/**
 * Watchdog persistente e reconciliador seguro da fila global do Google Flow.
 *
 * Responsabilidades:
 * 1. Detectar jobs locais/remotos estagnados, leases expirados, slots presos, workers desconectados,
 *    projetos remotos sem vínculo persistido, resultados concluídos sem download e filas persistidas órfãs.
 * 2. Executar protocolo de reconciliação fail-closed ANTES de qualquer reenvio:
 *    - consultar estado remoto (/health, /jobs, /projects, /media),
 *    - recuperar resultados já existentes sem gerar duplicado,
 *    - recuperar vínculos de projeto sem criar duplicado,
 *    - liberar somente recursos comprovadamente órfãos/não iniciados,
 *    - JAMAIS realizar reenvio pago indiscriminado quando o aceite remoto for incerto.
 * 3. Preservar integralmente mídias/referências aprovadas, pausas explícitas (`paused_by_user`),
 *    cancelamentos explícitos (`cancelled_by_user`) e gerações demoradas porém saudáveis (ex.: Veo Lower Priority).
 */

import fs from 'node:fs'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { projectRepository } from '../../repositories/projectRepository'
import {
  defaultAiStudioAsyncJobManager,
  type AiStudioAsyncJobManager,
} from './AiStudioAsyncJobManager'
import {
  persistentProductionQueueStore,
  type PersistentQueueItemRecord,
} from './PersistentProductionQueueStore'
import {
  backfillFlowProjectBindingFromLocalState,
  resolveOrRecoverFlowProjectBinding,
  type FlowProjectLookupProvider,
} from './flowProjectBindingManager'
import {
  getSharedFlowDispatchGovernor,
  type FlowDispatchGovernor,
  type ReapedFlowDispatchLease,
} from '../flow/FlowDispatchGovernor'
import type {
  FlowPilotHealthConcurrencyTelemetry,
} from '../flow/video/FlowPilotHttpProvider'
import type { FlowProviderJobResult } from '../flow/video/FlowProvider'
import { logger } from '../logging/logger'
import type {
  ReferenceBatchRecord,
  SceneFrameBatchRecord,
} from '../../../shared/aiStudio/ipcTypes'

export interface FlowWatchdogProvider extends FlowProjectLookupProvider {
  getHealth?: () => Promise<{
    ok: boolean
    version: string | null
    atlasConcurrency?: FlowPilotHealthConcurrencyTelemetry | null
  }>
  getJob?: (externalJobId: string) => Promise<FlowProviderJobResult>
  listJobs?: (filter?: { status?: string; limit?: number }) => Promise<FlowProviderJobResult[]>
  cancelJob?: (externalJobId: string) => Promise<boolean>
}

export interface FlowWatchdogThresholds {
  /** Tempo máximo saudável para imagem em `running` no FlowPilot antes de classificar como estagnada (padrão 18 min). */
  stagnantImageRuntimeMs: number
  /** Tempo máximo saudável para vídeo Veo em `running` no FlowPilot antes de classificar como estagnado (padrão 50 min). */
  stagnantVideoRuntimeMs: number
  /** Tempo máximo em `queued` sem avanço da cabeça da fila antes de acionar diagnóstico/recuperação (padrão 8 min). */
  stagnantQueueWaitMs: number
  /** Tempo máximo sem atividade em job local `running`/`awaiting_provider` sem `providerJobId` (padrão 3 min). */
  stagnantLocalNoProviderJobMs: number
  /** Limite máximo de ciclos de reconciliação por job (evita loops infinitos). */
  maxRecoveryAttemptsPerJob: number
}

export const DEFAULT_FLOW_WATCHDOG_THRESHOLDS: FlowWatchdogThresholds = {
  stagnantImageRuntimeMs: 18 * 60_000,
  stagnantVideoRuntimeMs: 50 * 60_000,
  stagnantQueueWaitMs: 8 * 60_000,
  stagnantLocalNoProviderJobMs: 3 * 60_000,
  maxRecoveryAttemptsPerJob: 6,
}

export type FlowWatchdogActionKind =
  | 'lease_reaped'
  | 'binding_backfilled'
  | 'binding_recovered_remote'
  | 'binding_account_mismatch'
  | 'binding_remote_inaccessible'
  | 'completed_run_hygiene_closed_batch'
  | 'completed_run_hygiene_cancelled_queue'
  | 'queue_item_completed_already_approved'
  | 'queue_item_rehydratable'
  | 'remote_result_ready_for_download'
  | 'stagnant_remote_head_detected'
  | 'unstarted_queued_job_reconciled'
  | 'uncertain_job_preserved_fail_closed'
  | 'orphan_local_job_released'
  | 'healthy_slow_job_preserved'
  | 'provider_disconnected_recovering'
  | 'auth_expired_needs_intervention'

export interface FlowWatchdogAction {
  kind: FlowWatchdogActionKind
  runId: string
  jobId?: string | null
  providerJobId?: string | null
  target?: string | null
  detail: string
  safeToResubmit?: boolean
}

export interface FlowWatchdogSweepReport {
  checkedAt: string
  providerConnected: boolean
  providerAuthenticated: boolean
  stagnantRemoteHeadJobIds: string[]
  reapedLeases: ReapedFlowDispatchLease[]
  actions: FlowWatchdogAction[]
  runsEligibleForResume: string[]
  skippedUserPausedRuns: string[]
  skippedCancelledRuns: string[]
  skippedCompletedRuns: string[]
  rehydratableQueueItems: PersistentQueueItemRecord[]
}

export interface FlowGlobalQueueWatchdogOptions {
  governor?: FlowDispatchGovernor
  asyncJobManager?: AiStudioAsyncJobManager
  thresholds?: Partial<FlowWatchdogThresholds>
  now?: () => number
}

function isRunFinalizedOrCompleted(
  status: string | null | undefined,
  productionState: string | null | undefined,
  lastCheckpointStep: string | null | undefined,
): boolean {
  return (
    status === 'completed' ||
    productionState === 'exported' ||
    lastCheckpointStep === 'manually_finalized'
  )
}

function isRunExplicitlyPaused(
  status: string | null | undefined,
  productionState: string | null | undefined,
  lastCheckpointStep: string | null | undefined,
): boolean {
  return (
    status === 'paused' ||
    productionState === 'paused' ||
    lastCheckpointStep === 'paused_by_user'
  )
}

function isRunExplicitlyCancelled(
  status: string | null | undefined,
  lastCheckpointStep: string | null | undefined,
): boolean {
  return status === 'cancelled' || lastCheckpointStep === 'cancelled_by_user'
}

export function isFlowRemoteJobStagnant(
  job: Pick<FlowProviderJobResult, 'status' | 'requestType' | 'startedAt' | 'createdAt' | 'modelUsed'> & {
    lastActivityAt?: string | null
    inProgressConfirmed?: boolean
  },
  nowMs: number,
  thresholds: FlowWatchdogThresholds = DEFAULT_FLOW_WATCHDOG_THRESHOLDS,
): { stagnant: boolean; ageMs: number; thresholdMs: number } {
  if (job.status !== 'running') {
    return { stagnant: false, ageMs: 0, thresholdMs: thresholds.stagnantImageRuntimeMs }
  }
  const referenceIso = job.lastActivityAt || job.startedAt || job.createdAt || ''
  const referenceMs = Date.parse(referenceIso)
  if (!Number.isFinite(referenceMs)) {
    return { stagnant: false, ageMs: 0, thresholdMs: thresholds.stagnantImageRuntimeMs }
  }
  const ageMs = Math.max(0, nowMs - referenceMs)
  const isVideo =
    job.requestType === 'video' || /veo/i.test(job.modelUsed ?? '')
  const thresholdMs = isVideo
    ? thresholds.stagnantVideoRuntimeMs
    : thresholds.stagnantImageRuntimeMs
  // EXT-FLOW-TIMEOUT-01: enquanto o Flow confirmar geração ativa/processando sem estagnação real, nunca marcar estagnado.
  if (job.inProgressConfirmed === true) {
    return { stagnant: false, ageMs, thresholdMs }
  }
  return { stagnant: ageMs > thresholdMs, ageMs, thresholdMs }
}

export class FlowGlobalQueueWatchdogService {
  private readonly governor: FlowDispatchGovernor
  private readonly asyncJobManager: AiStudioAsyncJobManager
  private readonly thresholds: FlowWatchdogThresholds
  private readonly now: () => number
  private readonly recoveryAttemptsByJob = new Map<string, number>()

  constructor(opts: FlowGlobalQueueWatchdogOptions = {}) {
    this.governor = opts.governor ?? getSharedFlowDispatchGovernor()
    this.asyncJobManager = opts.asyncJobManager ?? defaultAiStudioAsyncJobManager
    this.thresholds = {
      ...DEFAULT_FLOW_WATCHDOG_THRESHOLDS,
      ...(opts.thresholds ?? {}),
    }
    this.now = opts.now ?? Date.now
  }

  /**
   * Executa uma varredura completa de reconciliação persistente em todas as produções recentes:
   * - Colhe leases expirados do governador global;
   * - Consulta o estado remoto real (quando o provedor está acessível);
   * - Higieniza lotes/filas residuais em produções já concluídas/finalizadas;
   * - Respeita estritamente pausas e cancelamentos do usuário;
   * - Reconcilia vínculos remotos, resultados concluídos sem download, jobs presos em `queued`
   *   atrás de cabeça estagnada e jobs locais órfãos — mantendo fail-closed sobre cobranças incertas.
   */
  async runSweep(opts: {
    provider?: FlowWatchdogProvider | null
    currentAccountId?: string | null
    cancelStagnantUnstartedQueuedJobs?: boolean
    verifyRemoteProjectAccessibility?: boolean
    runLimit?: number
  } = {}): Promise<FlowWatchdogSweepReport> {
    const nowMs = this.now()
    const checkedAt = new Date(nowMs).toISOString()
    const actions: FlowWatchdogAction[] = []
    const runsEligibleForResume: string[] = []
    const skippedUserPausedRuns: string[] = []
    const skippedCancelledRuns: string[] = []
    const skippedCompletedRuns: string[] = []
    const rehydratableQueueItems: PersistentQueueItemRecord[] = []

    // 1. Colher slots/leases expirados do governador global imediatamente
    const reapedLeases = this.governor.reapExpiredLeases(nowMs)
    for (const lease of reapedLeases) {
      actions.push({
        kind: 'lease_reaped',
        runId: lease.runId,
        target: lease.targetKey,
        detail: `Slot global liberado automaticamente (${lease.reason}) após ${Math.round((lease.reapedAtMs - lease.grantedAtMs) / 1000)}s.`,
      })
    }

    // 2. Consultar estado real do provedor FlowPilot (/health + /jobs) sem consumir créditos
    const provider = opts.provider ?? null
    let providerConnected = false
    let providerAuthenticated = true
    const remoteJobsById = new Map<string, FlowProviderJobResult>()
    const stagnantRemoteHeadJobIds: string[] = []

    if (provider) {
      try {
        if (typeof provider.getHealth === 'function') {
          const health = await provider.getHealth()
          providerConnected = Boolean(health?.ok)
          const activeHealthJobs = health?.atlasConcurrency?.activeJobs ?? []
          for (const hj of activeHealthJobs) {
            if (hj.stagnant && !stagnantRemoteHeadJobIds.includes(hj.id)) {
              stagnantRemoteHeadJobIds.push(hj.id)
            }
          }
        } else {
          providerConnected = true
        }
      } catch {
        providerConnected = false
      }

      if (providerConnected && typeof provider.listJobs === 'function') {
        try {
          const jobs = await provider.listJobs({ limit: 100 })
          for (const rj of jobs) {
            remoteJobsById.set(rj.externalJobId, rj)
            const stag = isFlowRemoteJobStagnant(rj, nowMs, this.thresholds)
            if (stag.stagnant && !stagnantRemoteHeadJobIds.includes(rj.externalJobId)) {
              stagnantRemoteHeadJobIds.push(rj.externalJobId)
            }
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err ?? '')
          if (/401|signed_out|unauthorized|autentic/i.test(msg)) {
            providerAuthenticated = false
          } else if (/econnrefused|fetch failed|timeout|abort|network/i.test(msg)) {
            providerConnected = false
          }
        }
      }
    }

    const recentRuns = persistentProductionQueueStore.listRecentRunsForBootRecovery(opts.runLimit ?? 80)

    // Cache preguiçoso por sweep para `/projects` do FlowPilot: evita N chamadas sequenciais
    // de 25s no mesmo sweep quando várias produções ainda não têm vínculo local (forense 10/12/2026).
    let sweepRemoteProjects: Array<{ id: string; name?: string | null }> | null | undefined = undefined
    const fetchSweepRemoteProjectsOnce = async (): Promise<
      Array<{ id: string; name?: string | null }>
    > => {
      if (sweepRemoteProjects !== undefined) {
        return sweepRemoteProjects ?? []
      }
      if (!providerConnected || !provider || typeof provider.listFlowProjects !== 'function') {
        sweepRemoteProjects = null
        return []
      }
      try {
        sweepRemoteProjects = await provider.listFlowProjects()
        return sweepRemoteProjects
      } catch (err) {
        sweepRemoteProjects = null
        logger.warn('ai_studio.flow_watchdog.remote_projects_lookup_failed', {
          error: err instanceof Error ? err.message : String(err),
        })
        return []
      }
    }

    for (const runSummary of recentRuns) {
      const fullRun = aiStudioRepository.getRun(runSummary.id)
      const status = fullRun?.status ?? null
      const projectId = fullRun?.projectId ?? ''
      const productionState = fullRun?.productionState ?? runSummary.productionState
      const lastCheckpoint = fullRun?.lastCheckpointStep ?? runSummary.lastCheckpointStep

      // 2A. Produções já concluídas / exportadas / finalizadas manualmente:
      // JAMAIS retomar lotes ou manter filas Flow antigas rodando! Higieniza preservando 100% das mídias.
      if (isRunFinalizedOrCompleted(status, productionState, lastCheckpoint)) {
        skippedCompletedRuns.push(runSummary.id)
        this.hygieneCompletedRun(runSummary.id, runSummary.ownerUserId, checkedAt, actions)
        continue
      }

      // 2B. Pausas e cancelamentos explícitos do usuário são invioláveis
      if (isRunExplicitlyCancelled(status, lastCheckpoint)) {
        skippedCancelledRuns.push(runSummary.id)
        this.governor.cancelWaiting(runSummary.id)
        continue
      }
      if (isRunExplicitlyPaused(status, productionState, lastCheckpoint)) {
        skippedUserPausedRuns.push(runSummary.id)
        this.governor.pauseRun(runSummary.id)
        continue
      }

      // 3. Backfill / recuperação de vínculo canônico do projeto remoto Flow
      const runJobs = this.asyncJobManager.listJobsByRun(runSummary.id, runSummary.ownerUserId)
      const activeFlowJobs = runJobs.filter(
        (j) =>
          (j.toolName === 'flow_generate_image' || j.toolName === 'flow_generate_broll') &&
          (j.status === 'running' ||
            j.status === 'awaiting_provider' ||
            j.status === 'queued' ||
            j.status === 'downloading' ||
            j.status === 'reconciling' ||
            j.status === 'interrupted_recoverable'),
      )

      const project = projectId ? projectRepository.get(projectId) : null
      const expectedTitle = project?.name ? `Atlas AI Studio — ${project.name}` : null
      const bindingBefore = persistentProductionQueueStore.getFlowProjectBinding(runSummary.id)

      // Só consulta `/projects` remoto no FlowPilot se a produção realmente possui atividade Flow
      // (grafo visual, lote de referências/frames, jobs Flow ou itens na fila persistida).
      // Rascunhos sem atividade Flow nunca devem navegar a aba de controle do Chrome.
      let prefetchedRemoteProjects: Array<{ id: string; name?: string | null }> | undefined = undefined
      if (!bindingBefore?.flowProjectId?.trim()) {
        const hasFlowActivity =
          activeFlowJobs.length > 0 ||
          Boolean(aiStudioRepository.getVisualDependencyGraph(runSummary.id, runSummary.ownerUserId)) ||
          Boolean(aiStudioRepository.getLatestReferenceBatchByRun(runSummary.id, runSummary.ownerUserId)) ||
          Boolean(aiStudioRepository.getLatestSceneFrameBatchByRun(runSummary.id, runSummary.ownerUserId)) ||
          persistentProductionQueueStore.listItems({
            queueKind: 'flow_image',
            runId: runSummary.id,
            statuses: ['queued', 'running', 'waiting_retry'],
          }).length > 0 ||
          persistentProductionQueueStore.listItems({
            queueKind: 'flow_video',
            runId: runSummary.id,
            statuses: ['queued', 'running', 'waiting_retry'],
          }).length > 0

        if (hasFlowActivity && providerConnected && provider?.listFlowProjects) {
          prefetchedRemoteProjects = await fetchSweepRemoteProjectsOnce()
        } else {
          prefetchedRemoteProjects = []
        }
      }

      const bindingCheck = await resolveOrRecoverFlowProjectBinding({
        runId: runSummary.id,
        projectId,
        ownerUserId: runSummary.ownerUserId,
        expectedTitle,
        currentAccountId: opts.currentAccountId ?? null,
        provider: providerConnected ? provider : null,
        verifyRemoteAccessibility: Boolean(opts.verifyRemoteProjectAccessibility && providerConnected),
        prefetchedRemoteProjects,
      })

      if (bindingCheck.status === 'bound' && bindingCheck.recovered) {
        actions.push({
          kind:
            bindingCheck.recoverySource === 'remote_title_match' ||
            bindingCheck.recoverySource === 'remote_job_match'
              ? 'binding_recovered_remote'
              : 'binding_backfilled',
          runId: runSummary.id,
          detail: `Vínculo canônico do projeto Flow (${bindingCheck.flowProjectId}) recuperado via ${bindingCheck.recoverySource}.`,
        })
      } else if (!bindingBefore && bindingCheck.status === 'bound' && projectId) {
        backfillFlowProjectBindingFromLocalState({
          runId: runSummary.id,
          projectId,
          ownerUserId: runSummary.ownerUserId,
          accountId: opts.currentAccountId ?? null,
        })
      } else if (bindingCheck.status === 'account_mismatch') {
        actions.push({
          kind: 'binding_account_mismatch',
          runId: runSummary.id,
          detail: bindingCheck.message,
        })
        // Isola apenas esta produção — outras produções da conta atual seguem normalmente!
        this.governor.isolateRun(runSummary.id, 5 * 60_000, 'flow_account_mismatch')
        continue
      } else if (bindingCheck.status === 'remote_inaccessible') {
        actions.push({
          kind: 'binding_remote_inaccessible',
          runId: runSummary.id,
          detail: bindingCheck.message,
        })
        this.governor.isolateRun(runSummary.id, 5 * 60_000, 'flow_remote_project_inaccessible')
        continue
      }

      // 4. Reconciliar jobs assíncronos Flow ativos / interrompidos desta produção

      let runNeedsResume = false

      for (const job of activeFlowJobs) {
        const attempts = this.recoveryAttemptsByJob.get(job.jobId) ?? 0
        if (attempts >= this.thresholds.maxRecoveryAttemptsPerJob) {
          continue
        }

        // 4A. Verifica se o alvo já está aprovado em disco (evita 100% geração duplicada!)
        if (this.isJobTargetAlreadyApprovedOnDisk(runSummary.id, runSummary.ownerUserId, job.targetRefId, job.sceneNumber, job.toolName)) {
          await this.asyncJobManager
            .completeJob({
              jobId: job.jobId,
              providerJobId: job.providerJobId ?? undefined,
              result: {
                reconciledByWatchdog: true,
                reason: 'target_already_approved_on_disk',
              },
            })
            .catch(() => undefined)
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: job.requestId,
            status: 'released',
            actualCredits: 0,
            errorCode: 'WATCHDOG_ALREADY_APPROVED_ON_DISK',
          })
          actions.push({
            kind: 'queue_item_completed_already_approved',
            runId: runSummary.id,
            jobId: job.jobId,
            providerJobId: job.providerJobId,
            target: job.targetRefId ?? (job.sceneNumber != null ? `scene-${job.sceneNumber}` : null),
            detail: 'Alvo já aprovado em disco; job/reserva reconciliado sem reenvio.',
          })
          continue
        }

        // 4B. Sem providerJobId: job morreu localmente antes de enviar ao FlowPilot
        if (!job.providerJobId?.trim()) {
          const updatedAtMs = Date.parse(job.updatedAt || job.createdAt)
          const staleMs = Number.isFinite(updatedAtMs) ? Math.max(0, nowMs - updatedAtMs) : 0
          const isOrphanLocal =
            job.status === 'interrupted_recoverable' ||
            staleMs >= this.thresholds.stagnantLocalNoProviderJobMs
          if (!isOrphanLocal) continue

          // Fail-closed: qualquer ledger marcado como `uncertain_needs_reconciliation` (com ou sem
          // providerJobId — ex.: timeout HTTP após aceite remoto) bloqueia reenvio automático pago
          // até reconciliação explícita contra o provedor.
          const ledger = aiStudioRepository.getCostLedgerByRequestId(job.requestId)
          if (ledger && ledger.status === 'uncertain_needs_reconciliation') {
            actions.push({
              kind: 'uncertain_job_preserved_fail_closed',
              runId: runSummary.id,
              jobId: job.jobId,
              providerJobId: ledger.providerJobId ?? null,
              detail: ledger.providerJobId
                ? 'Job com aceite remoto incerto preservado (fail-closed, sem reenvio pago).'
                : 'Job com envio remoto incerto sem providerJobId preservado (fail-closed até reconciliação no FlowPilot).',
              safeToResubmit: false,
            })
            continue
          }

          this.recoveryAttemptsByJob.set(job.jobId, attempts + 1)
          await this.asyncJobManager
            .failJob({
              jobId: job.jobId,
              errorCode: 'FLOW_LOCAL_ORPHAN_RECONCILED',
              errorMessage: 'Job local sem submissão confirmada ao FlowPilot reconciliado automaticamente.',
              recoverable: true,
            })
            .catch(() => undefined)
          if (ledger && ledger.status === 'reserved' && !ledger.providerJobId) {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: job.requestId,
              status: 'released',
              actualCredits: 0,
              errorCode: 'FLOW_LOCAL_ORPHAN_RELEASED',
            })
          }
          this.resetBatchItemForSafeRetry(
            runSummary.id,
            runSummary.ownerUserId,
            job.targetRefId,
            job.sceneNumber,
            job.toolName,
            checkedAt,
            'Job local sem envio remoto reconciliado pelo watchdog.',
          )
          runNeedsResume = true
          actions.push({
            kind: 'orphan_local_job_released',
            runId: runSummary.id,
            jobId: job.jobId,
            target: job.targetRefId ?? (job.sceneNumber != null ? `scene-${job.sceneNumber}` : null),
            detail: 'Job local estagnado sem envio ao Flow liberado com segurança.',
            safeToResubmit: true,
          })
          continue
        }

        // 4C. Job possui providerJobId — reconciliar com estado remoto real
        const providerJobId = job.providerJobId.trim()
        if (!provider || !providerConnected) {
          await this.asyncJobManager
            .recordCheckpoint({
              jobId: job.jobId,
              status: 'reconciling',
              checkpoint: 'recovering_connection',
              progressPercent: 0,
              stageLabel: `Recuperando conexão com o Google Flow (job ${providerJobId})`,
              providerJobId,
            })
            .catch(() => undefined)
          actions.push({
            kind: 'provider_disconnected_recovering',
            runId: runSummary.id,
            jobId: job.jobId,
            providerJobId,
            detail: 'FlowPilot temporariamente inacessível; preservado em recuperação sem reenvio duplicado.',
            safeToResubmit: false,
          })
          continue
        }

        if (!providerAuthenticated) {
          actions.push({
            kind: 'auth_expired_needs_intervention',
            runId: runSummary.id,
            jobId: job.jobId,
            providerJobId,
            detail: 'Sessão Google Flow desconectada/expirada — intervenção de login necessária sem mascarar erro.',
            safeToResubmit: false,
          })
          continue
        }

        let remoteJob: FlowProviderJobResult | null = remoteJobsById.get(providerJobId) ?? null
        let remoteNotFound = false
        if (!remoteJob && typeof provider.getJob === 'function') {
          try {
            remoteJob = await provider.getJob(providerJobId)
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err ?? '')
            if (/\b404\b|not.?found|job_not_found/i.test(msg)) {
              remoteNotFound = true
            }
          }
        }

        // 4C.1 Concluído remotamente sem download local -> sinalizar importação SEM regerar!
        if (remoteJob && remoteJob.status === 'completed' && remoteJob.assets && remoteJob.assets.length > 0) {
          await this.asyncJobManager
            .recordCheckpoint({
              jobId: job.jobId,
              status: 'downloading',
              checkpoint: 'completed_in_flow',
              progressPercent: 0,
              stageLabel: `Resultado remoto já concluído (${providerJobId}) — pronto para download sem duplicar`,
              providerJobId,
            })
            .catch(() => undefined)
          runNeedsResume = true
          actions.push({
            kind: 'remote_result_ready_for_download',
            runId: runSummary.id,
            jobId: job.jobId,
            providerJobId,
            target: job.targetRefId ?? (job.sceneNumber != null ? `scene-${job.sceneNumber}` : null),
            detail: 'Mídia já concluída no FlowPilot detectada; marcada para download sem nova geração.',
            safeToResubmit: false,
          })
          continue
        }

        // 4C.2 Job em `queued` (NUNCA iniciado no Chrome, startedAt == null!)
        if (remoteJob && remoteJob.status === 'queued' && !remoteJob.startedAt) {
          const queuedAtMs = Date.parse(remoteJob.createdAt || job.createdAt)
          const queuedAgeMs = Number.isFinite(queuedAtMs) ? Math.max(0, nowMs - queuedAtMs) : 0
          const blockedByStagnantHead = stagnantRemoteHeadJobIds.length > 0
          const queueStagnant =
            blockedByStagnantHead || queuedAgeMs >= this.thresholds.stagnantQueueWaitMs

          // Sempre corrige status falso ("Gerando no Flow" -> "Solicitação aceita pelo Flow")!
          await this.asyncJobManager
            .recordCheckpoint({
              jobId: job.jobId,
              status: 'awaiting_provider',
              checkpoint: queueStagnant ? 'reconciling_provider_job' : 'provider_stage:queued',
              progressPercent: 0,
              stageLabel: blockedByStagnantHead
                ? `Aguardando vaga na fila · bloqueado por job estagnado (${stagnantRemoteHeadJobIds[0]})`
                : 'Solicitação aceita pelo Flow · aguardando vaga na fila',
              providerJobId,
            })
            .catch(() => undefined)

          this.syncBatchItemPipelineStage(
            runSummary.id,
            runSummary.ownerUserId,
            job.targetRefId,
            job.sceneNumber,
            job.toolName,
            queueStagnant ? 'reconciling' : 'accepted_by_flow',
            checkedAt,
          )

          if (queueStagnant) {
            this.recoveryAttemptsByJob.set(job.jobId, attempts + 1)
            let cancelledBeforeStart = false
            if (opts.cancelStagnantUnstartedQueuedJobs && typeof provider.cancelJob === 'function') {
              cancelledBeforeStart = await provider.cancelJob(providerJobId).catch(() => false)
            }
            if (cancelledBeforeStart) {
              aiStudioRepository.updateCostLedgerEntryStatus({
                requestId: job.requestId,
                status: 'released',
                actualCredits: 0,
                errorCode: 'FLOW_UNSTARTED_QUEUED_JOB_CANCELLED_FOR_RECOVERY',
              })
              await this.asyncJobManager
                .failJob({
                  jobId: job.jobId,
                  errorCode: 'FLOW_QUEUE_HEAD_STAGNANT',
                  errorMessage: `Job ${providerJobId} nunca iniciado cancelado com segurança (0 créditos) para retomada após desbloqueio da fila.`,
                  recoverable: true,
                  providerJobId,
                })
                .catch(() => undefined)
              this.resetBatchItemForSafeRetry(
                runSummary.id,
                runSummary.ownerUserId,
                job.targetRefId,
                job.sceneNumber,
                job.toolName,
                checkedAt,
                'Job na fila (não iniciado) liberado com segurança após desbloqueio do FlowPilot.',
              )
              runNeedsResume = true
            }
            actions.push({
              kind: 'unstarted_queued_job_reconciled',
              runId: runSummary.id,
              jobId: job.jobId,
              providerJobId,
              target: job.targetRefId ?? (job.sceneNumber != null ? `scene-${job.sceneNumber}` : null),
              detail: blockedByStagnantHead
                ? `Job ${providerJobId} ainda em queued (0 créditos; nunca iniciou) bloqueado por cabeça estagnada (${stagnantRemoteHeadJobIds.join(', ')}).${cancelledBeforeStart ? ' Cancelado com segurança para reenvio limpo.' : ''}`
                : `Job ${providerJobId} aguardando na fila há ${Math.round(queuedAgeMs / 60_000)} min sem iniciar.`,
              safeToResubmit: cancelledBeforeStart,
            })
          }
          continue
        }

        // 4C.3 Job em `running` no FlowPilot: distinguir geração demorada saudável de job estagnado!
        if (remoteJob && remoteJob.status === 'running') {
          const stag = isFlowRemoteJobStagnant(remoteJob, nowMs, this.thresholds)
          if (!stag.stagnant) {
            actions.push({
              kind: 'healthy_slow_job_preserved',
              runId: runSummary.id,
              jobId: job.jobId,
              providerJobId,
              target: job.targetRefId ?? (job.sceneNumber != null ? `scene-${job.sceneNumber}` : null),
              detail: `Job remoto ${providerJobId} ativo e saudável (${Math.round(stag.ageMs / 1000)}s / limite ${Math.round(stag.thresholdMs / 1000)}s) — preservado.`,
              safeToResubmit: false,
            })
            continue
          }

          // Estagnado acima do limite rígido (ex.: 1556 preso há 6h): marca fail-closed para reconciliação!
          this.recoveryAttemptsByJob.set(job.jobId, attempts + 1)
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: job.requestId,
            status: 'uncertain_needs_reconciliation',
            actualCredits: null,
            providerJobId,
            errorCode: 'FLOW_REMOTE_JOB_STAGNANT',
            metadataPatch: {
              watchdogDetectedStagnantAt: checkedAt,
              stagnantAgeMs: stag.ageMs,
              thresholdMs: stag.thresholdMs,
            },
          })
          await this.asyncJobManager
            .recordCheckpoint({
              jobId: job.jobId,
              status: 'reconciling',
              checkpoint: 'reconciling_provider_job',
              progressPercent: 0,
              stageLabel: `Job remoto estagnado (${Math.round(stag.ageMs / 60_000)} min) — reconciliando sem duplicar cobrança`,
              providerJobId,
            })
            .catch(() => undefined)
          this.syncBatchItemPipelineStage(
            runSummary.id,
            runSummary.ownerUserId,
            job.targetRefId,
            job.sceneNumber,
            job.toolName,
            'reconciling',
            checkedAt,
          )
          actions.push({
            kind: 'stagnant_remote_head_detected',
            runId: runSummary.id,
            jobId: job.jobId,
            providerJobId,
            target: job.targetRefId ?? (job.sceneNumber != null ? `scene-${job.sceneNumber}` : null),
            detail: `Job remoto ${providerJobId} preso em running há ${Math.round(stag.ageMs / 60_000)} min (teto ${Math.round(stag.thresholdMs / 60_000)} min). Marcado para reconciliação fail-closed sem reenvio pago cego.`,
            safeToResubmit: false,
          })
          continue
        }

        // 4C.4 Job confirmado `not_found`, `cancelled` ou `failed` definitivo sem cobrança incerta
        if (
          remoteNotFound ||
          (remoteJob && (remoteJob.status === 'cancelled' || remoteJob.status === 'failed'))
        ) {
          const errText = remoteJob?.errorMessage ?? ''
          const errCode = remoteJob?.errorCode ?? ''
          const isUncertainTimeout =
            /timeout|lane_stagnant_timeout|exists_in_flow|cdp_evaluate_timeout/i.test(
              `${errCode} ${errText}`,
            )
          if (isUncertainTimeout) {
            aiStudioRepository.updateCostLedgerEntryStatus({
              requestId: job.requestId,
              status: 'uncertain_needs_reconciliation',
              actualCredits: null,
              providerJobId,
              errorCode: 'FLOW_REMOTE_RESULT_UNCERTAIN',
            })
            actions.push({
              kind: 'uncertain_job_preserved_fail_closed',
              runId: runSummary.id,
              jobId: job.jobId,
              providerJobId,
              detail: `Job ${providerJobId} terminou com timeout/estado incerto — preservado fail-closed até inspeção de mídia remota.`,
              safeToResubmit: false,
            })
            continue
          }

          this.recoveryAttemptsByJob.set(job.jobId, attempts + 1)
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: job.requestId,
            status: 'released',
            actualCredits: 0,
            providerJobId,
            errorCode: remoteNotFound ? 'FLOW_JOB_NOT_FOUND' : 'FLOW_JOB_DEFINITIVELY_FAILED',
          })
          await this.asyncJobManager
            .failJob({
              jobId: job.jobId,
              errorCode: remoteNotFound ? 'FLOW_JOB_NOT_FOUND' : 'FLOW_GENERATION_FAILED',
              errorMessage: remoteNotFound
                ? `Job remoto ${providerJobId} não existe mais no FlowPilot; liberado para reenvio seguro.`
                : errText || `Job remoto ${providerJobId} encerrado sem resultado.`,
              recoverable: true,
              providerJobId,
            })
            .catch(() => undefined)
          this.resetBatchItemForSafeRetry(
            runSummary.id,
            runSummary.ownerUserId,
            job.targetRefId,
            job.sceneNumber,
            job.toolName,
            checkedAt,
            'Falha remota definitiva reconciliada — pronto para nova tentativa.',
          )
          runNeedsResume = true
          actions.push({
            kind: 'orphan_local_job_released',
            runId: runSummary.id,
            jobId: job.jobId,
            providerJobId,
            target: job.targetRefId ?? (job.sceneNumber != null ? `scene-${job.sceneNumber}` : null),
            detail: remoteNotFound
              ? `Job ${providerJobId} ausente no provedor; reserva liberada com segurança.`
              : `Job ${providerJobId} falhou definitivamente sem mídia; liberado para nova tentativa.`,
            safeToResubmit: true,
          })
        }
      }

      // 5. Reconciliar fila persistida (`ai_studio_production_queues`) desta produção ativa
      for (const qKind of ['flow_image', 'flow_video'] as const) {
        const persistedItems = persistentProductionQueueStore.listItems({
          queueKind: qKind,
          runId: runSummary.id,
          statuses: ['queued', 'waiting_retry'],
        })
        for (const item of persistedItems) {
          const payload = (item.payload ?? {}) as Record<string, unknown>
          const targetRefId = typeof payload.referenceId === 'string' ? payload.referenceId : null
          const sceneNumber =
            typeof payload.sceneNumber === 'number' && Number.isFinite(payload.sceneNumber)
              ? payload.sceneNumber
              : null
          const toolName = qKind === 'flow_video' ? 'flow_generate_broll' : 'flow_generate_image'
          if (
            this.isJobTargetAlreadyApprovedOnDisk(
              runSummary.id,
              runSummary.ownerUserId,
              targetRefId,
              sceneNumber,
              toolName,
            )
          ) {
            persistentProductionQueueStore.updateItem(item.id, {
              status: 'completed',
              finishedAt: checkedAt,
            })
            actions.push({
              kind: 'queue_item_completed_already_approved',
              runId: runSummary.id,
              target: item.targetKey,
              detail: `Item persistido ${item.id} (${qKind}) já aprovado em disco; concluído sem duplicar.`,
            })
          } else {
            rehydratableQueueItems.push(item)
            actions.push({
              kind: 'queue_item_rehydratable',
              runId: runSummary.id,
              target: item.targetKey,
              detail: `Item persistido ${item.id} (${qKind}) pronto para re-hidratação na fila global.`,
            })
          }
        }
      }

      if (runNeedsResume && !runsEligibleForResume.includes(runSummary.id)) {
        runsEligibleForResume.push(runSummary.id)
      }
    }

    if (actions.length > 0 || stagnantRemoteHeadJobIds.length > 0) {
      logger.info('ai_studio.flow_watchdog.sweep_completed', {
        checkedAt,
        providerConnected,
        providerAuthenticated,
        stagnantRemoteHeadJobIds,
        reapedLeases: reapedLeases.length,
        actionsCount: actions.length,
        runsEligibleForResume: runsEligibleForResume.length,
        rehydratableQueueItems: rehydratableQueueItems.length,
      })
    }

    return {
      checkedAt,
      providerConnected,
      providerAuthenticated,
      stagnantRemoteHeadJobIds,
      reapedLeases,
      actions,
      runsEligibleForResume,
      skippedUserPausedRuns,
      skippedCancelledRuns,
      skippedCompletedRuns,
      rehydratableQueueItems,
    }
  }

  private hygieneCompletedRun(
    runId: string,
    ownerUserId: string,
    nowIso: string,
    actions: FlowWatchdogAction[],
  ): void {
    // 1. Fechar batches residuais ainda em 'running' / 'paused' para não continuarem fazendo polling
    const refBatch = aiStudioRepository.getLatestReferenceBatchByRun(runId, ownerUserId)
    if (refBatch && (refBatch.status === 'running' || refBatch.status === 'paused')) {
      const updated: ReferenceBatchRecord = {
        ...refBatch,
        status: 'completed',
        currentPhase: 'completed',
        finishedAt: refBatch.finishedAt ?? nowIso,
        currentRefId: null,
        currentStageLabel: 'Produção já finalizada — lote encerrado automaticamente preservando referências aprovadas.',
        updatedAt: nowIso,
      }
      aiStudioRepository.saveReferenceBatch(updated)
      actions.push({
        kind: 'completed_run_hygiene_closed_batch',
        runId,
        target: refBatch.batchId,
        detail: `Lote de referências residual (${refBatch.batchId}) fechado em produção já finalizada.`,
      })
    }

    const frameBatch = aiStudioRepository.getLatestSceneFrameBatchByRun(runId, ownerUserId)
    if (frameBatch && (frameBatch.status === 'running' || frameBatch.status === 'paused')) {
      const updated: SceneFrameBatchRecord = {
        ...frameBatch,
        status: 'completed',
        currentPhase: 'completed',
        finishedAt: frameBatch.finishedAt ?? nowIso,
        currentSceneNumber: null,
        currentSceneId: null,
        nextSceneNumber: null,
        nextSceneId: null,
        currentStageLabel: 'Produção já finalizada — lote encerrado automaticamente sem polling residual.',
        updatedAt: nowIso,
      }
      aiStudioRepository.saveSceneFrameBatch(updated)
      actions.push({
        kind: 'completed_run_hygiene_closed_batch',
        runId,
        target: frameBatch.batchId,
        detail: `Lote de frames/B-roll residual (${frameBatch.batchId}) fechado em produção já finalizada.`,
      })
    }

    // 2. Cancelar itens órfãos na fila persistida `ai_studio_production_queues`
    for (const qKind of ['flow_image', 'flow_video'] as const) {
      const stale = persistentProductionQueueStore.listItems({
        queueKind: qKind,
        runId,
        statuses: ['queued', 'running', 'waiting_retry', 'paused'],
      })
      for (const item of stale) {
        persistentProductionQueueStore.updateItem(item.id, {
          status: 'cancelled',
          lastError: 'Produção já concluída/finalizada — item residual encerrado automaticamente.',
          finishedAt: nowIso,
        })
        actions.push({
          kind: 'completed_run_hygiene_cancelled_queue',
          runId,
          target: item.targetKey,
          detail: `Item residual ${item.id} (${qKind}) removido de produção já finalizada.`,
        })
      }
    }
  }

  private isJobTargetAlreadyApprovedOnDisk(
    runId: string,
    ownerUserId: string,
    targetRefId: string | null,
    sceneNumber: number | null,
    toolName: string,
  ): boolean {
    if (targetRefId && toolName === 'flow_generate_image' && sceneNumber == null) {
      const graphRec = aiStudioRepository.getVisualDependencyGraph(runId, ownerUserId)
      const node = graphRec?.graph?.nodes?.[targetRefId]
      if (
        node &&
        (node.status === 'approved' || node.status === 'permanent_registered') &&
        node.currentLocalPath &&
        fs.existsSync(node.currentLocalPath)
      ) {
        return true
      }
      return false
    }
    if (sceneNumber != null) {
      const assets = aiStudioRepository.listSceneAssetsByRun(runId, ownerUserId)
      const wantKind = toolName === 'flow_generate_broll' ? 'broll_video' : 'frame_image'
      return assets.some(
        (a) =>
          a.sceneNumber === sceneNumber &&
          a.assetRole === wantKind &&
          a.approvalStatus === 'approved' &&
          Boolean(a.localPath && fs.existsSync(a.localPath)),
      )
    }
    return false
  }

  private syncBatchItemPipelineStage(
    runId: string,
    ownerUserId: string,
    targetRefId: string | null,
    sceneNumber: number | null,
    toolName: string,
    stage: 'accepted_by_flow' | 'reconciling',
    nowIso: string,
  ): void {
    if (targetRefId && sceneNumber == null && toolName === 'flow_generate_image') {
      const refBatch = aiStudioRepository.getLatestReferenceBatchByRun(runId, ownerUserId)
      const item = refBatch?.items?.[targetRefId]
      if (refBatch && item && item.status === 'generating' && item.pipelineStage !== stage) {
        item.pipelineStage = stage
        item.updatedAt = nowIso
        if (stage === 'reconciling') {
          refBatch.currentStageLabel = `Recuperando geração interrompida / fila estagnada (${item.label})...`
        } else {
          refBatch.currentStageLabel = `Solicitação aceita pelo Flow — aguardando vaga na fila (${item.label})...`
        }
        refBatch.updatedAt = nowIso
        aiStudioRepository.saveReferenceBatch(refBatch)
      }
      return
    }
    if (sceneNumber != null) {
      const frameBatch = aiStudioRepository.getLatestSceneFrameBatchByRun(runId, ownerUserId)
      const item = frameBatch?.items?.[String(sceneNumber)]
      if (!frameBatch || !item) return
      if (toolName === 'flow_generate_broll') {
        if (item.videoStatus === 'generating' && item.videoPipelineStage !== stage) {
          item.videoPipelineStage = stage
          item.updatedAt = nowIso
          frameBatch.updatedAt = nowIso
          aiStudioRepository.saveSceneFrameBatch(frameBatch)
        }
      } else if (item.status === 'generating' && item.framePipelineStage !== stage) {
        item.framePipelineStage = stage
        item.updatedAt = nowIso
        frameBatch.updatedAt = nowIso
        aiStudioRepository.saveSceneFrameBatch(frameBatch)
      }
    }
  }

  private resetBatchItemForSafeRetry(
    runId: string,
    ownerUserId: string,
    targetRefId: string | null,
    sceneNumber: number | null,
    toolName: string,
    nowIso: string,
    reason: string,
  ): void {
    if (targetRefId && sceneNumber == null && toolName === 'flow_generate_image') {
      const refBatch = aiStudioRepository.getLatestReferenceBatchByRun(runId, ownerUserId)
      const item = refBatch?.items?.[targetRefId]
      if (refBatch && item && (item.status === 'generating' || item.status === 'failed')) {
        item.status = 'pending'
        item.pipelineStage = 'queued'
        item.providerJobId = null
        item.currentJobId = null
        item.lastDecisionReason = reason
        item.updatedAt = nowIso
        refBatch.updatedAt = nowIso
        aiStudioRepository.saveReferenceBatch(refBatch)
      }
      return
    }
    if (sceneNumber != null) {
      const frameBatch = aiStudioRepository.getLatestSceneFrameBatchByRun(runId, ownerUserId)
      const item = frameBatch?.items?.[String(sceneNumber)]
      if (!frameBatch || !item) return
      if (toolName === 'flow_generate_broll') {
        if (item.videoStatus === 'generating' || item.videoStatus === 'error') {
          item.videoStatus = 'ready_to_generate'
          item.videoPipelineStage = 'queued'
          item.videoProviderJobId = null
          item.currentVideoJobId = null
          item.updatedAt = nowIso
          frameBatch.updatedAt = nowIso
          aiStudioRepository.saveSceneFrameBatch(frameBatch)
        }
      } else if (item.status === 'generating' || item.status === 'failed') {
        item.status = 'pending'
        item.framePipelineStage = 'queued'
        item.providerJobId = null
        item.currentJobId = null
        item.lastDecisionReason = reason
        item.updatedAt = nowIso
        frameBatch.updatedAt = nowIso
        aiStudioRepository.saveSceneFrameBatch(frameBatch)
      }
    }
  }
}
