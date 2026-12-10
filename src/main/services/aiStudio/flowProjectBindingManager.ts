/**
 * Gerenciador canônico de vínculo entre produções locais do Atlas Studio e projetos remotos
 * do Google Flow (`ai_studio_flow_project_bindings` + `ai_studio_reference_graphs`).
 *
 * Garante:
 * - Toda criação, descoberta ou reconciliação de `flowProjectId` é persistida atomicamente
 *   na tabela canônica `ai_studio_flow_project_bindings` (além do grafo visual).
 * - Isolamento estrito entre produções (bloqueia vínculo duplicado no mesmo `flowProjectId`).
 * - Recuperação de projetos criados remotamente sem ID persistido localmente (via listagem
 *   de projetos/jobs do FlowPilot com correspondência exata de título normalizado) sem duplicar projetos.
 * - Detecção explícita de projeto remoto inacessível/excluído ou vínculo de conta Google incorreta.
 */

import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { logger } from '../logging/logger'
import { buildFlowProjectUrl } from './remoteFlowReconciliation'
import {
  persistentProductionQueueStore,
  type FlowProjectBindingRecord,
} from './PersistentProductionQueueStore'

export interface FlowProjectLookupProvider {
  listFlowProjects?: () => Promise<Array<{ id: string; name?: string | null }>>
  listJobs?: (filter?: { status?: string; limit?: number }) => Promise<
    Array<{
      externalJobId: string
      status: string
      flowProjectId?: string | null
      promptText?: string | null
      createdAt?: string | null
    }>
  >
  listProjectMedia?: (
    flowProjectId: string,
    limit?: number,
  ) => Promise<Array<{ id?: string; mediaId?: string | null }>>
}

export interface RecordFlowProjectBindingInput {
  runId: string
  projectId: string
  ownerUserId?: string
  flowProjectId: string | null | undefined
  flowProjectTitle?: string | null
  accountId?: string | null
  jobId?: string | null
  mediaId?: string | null
  reason?: string
}

export interface RecordFlowProjectBindingResult {
  recorded: boolean
  conflictRunId: string | null
  binding: FlowProjectBindingRecord | null
}

export type FlowProjectBindingVerificationOutcome =
  | {
      status: 'bound'
      flowProjectId: string
      flowProjectTitle: string | null
      accountId: string | null
      recovered: boolean
      recoverySource: 'canonical_binding' | 'graph_backfill' | 'ledger_backfill' | 'remote_title_match' | 'remote_job_match'
      binding: FlowProjectBindingRecord | null
    }
  | {
      status: 'missing_local_project'
      expectedTitle: string | null
      message: string
    }
  | {
      status: 'account_mismatch'
      flowProjectId: string
      boundAccountId: string
      currentAccountId: string
      message: string
    }
  | {
      status: 'remote_inaccessible'
      flowProjectId: string
      message: string
    }
  | {
      status: 'cross_run_conflict'
      flowProjectId: string
      otherRunId: string
      message: string
    }

export function normalizeFlowProjectTitle(raw: string | null | undefined): string {
  return String(raw ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[—–−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

/**
 * Registra/atualiza o vínculo canônico `runId <-> flowProjectId` em `ai_studio_flow_project_bindings`,
 * validando isolamento entre produções (jamais permite que duas produções compartilhem o mesmo
 * projeto remoto no Google Flow).
 */
export function recordCanonicalFlowProjectBinding(
  input: RecordFlowProjectBindingInput,
): RecordFlowProjectBindingResult {
  const cleanFlowProjectId = input.flowProjectId?.trim() || ''
  if (!cleanFlowProjectId) {
    return { recorded: false, conflictRunId: null, binding: null }
  }

  try {
    const conflict = persistentProductionQueueStore.findOtherRunBoundToFlowProject(
      cleanFlowProjectId,
      input.runId,
    )
    if (conflict) {
      logger.warn('ai_studio.flow_project_binding.cross_run_conflict', {
        runId: input.runId,
        conflictRunId: conflict.runId,
        flowProjectId: cleanFlowProjectId,
        reason: input.reason ?? 'unspecified',
      })
      return {
        recorded: false,
        conflictRunId: conflict.runId,
        binding: conflict,
      }
    }

    const binding = persistentProductionQueueStore.upsertFlowProjectBinding({
      runId: input.runId,
      ownerUserId: input.ownerUserId?.trim() || aiStudioRepository.getRun(input.runId)?.ownerUserId || 'local_default',
      projectId: input.projectId,
      flowProjectId: cleanFlowProjectId,
      flowProjectUrl: buildFlowProjectUrl(cleanFlowProjectId),
      flowProjectTitle: input.flowProjectTitle ?? null,
      accountId: input.accountId ?? null,
      appendJobId: input.jobId ?? null,
      appendMediaId: input.mediaId ?? null,
      historyEvent: {
        event: input.reason ?? 'flow_project_bound',
        jobId: input.jobId ?? null,
        mediaId: input.mediaId ?? null,
      },
    })
    return { recorded: true, conflictRunId: null, binding }
  } catch (err) {
    logger.warn('ai_studio.flow_project_binding.upsert_failed', {
      runId: input.runId,
      flowProjectId: cleanFlowProjectId,
      error: err instanceof Error ? err.message : String(err),
    })
    return { recorded: false, conflictRunId: null, binding: null }
  }
}

/**
 * Backfill seguro do vínculo canônico a partir de dados já persistidos (grafo visual ou ledger),
 * preservando integralmente produções criadas antes da gravação obrigatória em `ai_studio_flow_project_bindings`.
 */
export function backfillFlowProjectBindingFromLocalState(params: {
  runId: string
  projectId: string
  ownerUserId: string
  accountId?: string | null
}): FlowProjectBindingRecord | null {
  const existing = persistentProductionQueueStore.getFlowProjectBinding(params.runId)
  if (existing?.flowProjectId?.trim()) {
    return existing
  }

  const graphRec = aiStudioRepository.getVisualDependencyGraph(params.runId, params.ownerUserId)
  const graphFlowId = graphRec?.flowProjectId?.trim() || null
  if (graphFlowId) {
    const res = recordCanonicalFlowProjectBinding({
      runId: params.runId,
      projectId: params.projectId,
      flowProjectId: graphFlowId,
      flowProjectTitle: graphRec?.flowProjectTitle ?? null,
      accountId: params.accountId ?? null,
      reason: 'backfilled_from_reference_graph',
    })
    if (res.recorded && res.binding) return res.binding
  }

  // Último recurso local: metadados do ledger de custos desta execução
  const ledger = aiStudioRepository.listCostLedgerByRun(params.runId)
  for (const entry of ledger) {
    const meta = (entry.metadata ?? {}) as Record<string, unknown>
    const ledgerFlowId =
      typeof meta.flowProjectId === 'string' && meta.flowProjectId.trim()
        ? meta.flowProjectId.trim()
        : null
    if (!ledgerFlowId) continue
    const res = recordCanonicalFlowProjectBinding({
      runId: params.runId,
      projectId: params.projectId,
      flowProjectId: ledgerFlowId,
      flowProjectTitle:
        typeof meta.flowProjectTitle === 'string' && meta.flowProjectTitle.trim()
          ? meta.flowProjectTitle.trim()
          : graphRec?.flowProjectTitle ?? null,
      accountId:
        (typeof meta.accountId === 'string' && meta.accountId.trim()) ||
        params.accountId ||
        null,
      jobId: entry.providerJobId ?? null,
      reason: 'backfilled_from_cost_ledger',
    })
    if (res.recorded && res.binding) return res.binding
  }

  return null
}

/**
 * Resolve, valida ou recupera o vínculo do projeto remoto no Google Flow antes de despachar
 * ou reconciliar gerações:
 * 1) Reaproveita vínculo canônico (ou backfill do grafo/ledger).
 * 2) Verifica divergência de conta Google (`account_mismatch`).
 * 3) Se `verifyRemoteAccessibility` estiver ativo, confirma que o projeto remoto existe/está acessível.
 * 4) Se não há ID local, tenta recuperar um projeto já criado remotamente com o título exato
 *    da produção (evitando projetos duplicados no Flow).
 */
export async function resolveOrRecoverFlowProjectBinding(params: {
  runId: string
  projectId: string
  ownerUserId: string
  expectedTitle?: string | null
  currentAccountId?: string | null
  provider?: FlowProjectLookupProvider | null
  verifyRemoteAccessibility?: boolean
  /** Lista pré-buscada de projetos remotos (evita múltiplas navegações Chrome no mesmo sweep). */
  prefetchedRemoteProjects?: Array<{ id: string; name?: string | null }> | null
}): Promise<FlowProjectBindingVerificationOutcome> {
  const existing = persistentProductionQueueStore.getFlowProjectBinding(params.runId)
  let binding: FlowProjectBindingRecord | null = existing
  let recoverySource: 'canonical_binding' | 'graph_backfill' | 'ledger_backfill' | 'remote_title_match' | 'remote_job_match' =
    'canonical_binding'
  let recovered = false

  if (!binding?.flowProjectId?.trim()) {
    const graphRec = aiStudioRepository.getVisualDependencyGraph(params.runId, params.ownerUserId)
    const graphFlowId = graphRec?.flowProjectId?.trim() || null
    const backfilled = backfillFlowProjectBindingFromLocalState({
      runId: params.runId,
      projectId: params.projectId,
      ownerUserId: params.ownerUserId,
      accountId: params.currentAccountId ?? null,
    })
    if (backfilled?.flowProjectId) {
      binding = backfilled
      recovered = true
      recoverySource = graphFlowId ? 'graph_backfill' : 'ledger_backfill'
    }
  }

  // Caso 1: temos um flowProjectId local — validar conta, conflito e acessibilidade remota
  if (binding?.flowProjectId?.trim()) {
    const boundFlowId = binding.flowProjectId.trim()
    const conflict = persistentProductionQueueStore.findOtherRunBoundToFlowProject(
      boundFlowId,
      params.runId,
    )
    if (conflict) {
      return {
        status: 'cross_run_conflict',
        flowProjectId: boundFlowId,
        otherRunId: conflict.runId,
        message: `Conflito de isolamento: o projeto remoto Flow "${boundFlowId}" já está vinculado à produção "${conflict.runId}".`,
      }
    }

    const boundAccount = binding.accountId?.trim() || null
    const currentAccount = params.currentAccountId?.trim() || null
    if (boundAccount && currentAccount && boundAccount.toLowerCase() !== currentAccount.toLowerCase()) {
      return {
        status: 'account_mismatch',
        flowProjectId: boundFlowId,
        boundAccountId: boundAccount,
        currentAccountId: currentAccount,
        message: `O projeto remoto Flow "${boundFlowId}" pertence à conta "${boundAccount}", mas a sessão ativa atual é "${currentAccount}".`,
      }
    }

    if (params.verifyRemoteAccessibility && params.provider) {
      let accessible = true
      let inaccessibleReason = ''
      if (typeof params.provider.listProjectMedia === 'function') {
        try {
          await params.provider.listProjectMedia(boundFlowId, 1)
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err ?? '')
          if (
            /\b404\b|not.?found|project_not_found|deleted|inaccessible|permission|forbidden|\b403\b/i.test(
              msg,
            )
          ) {
            accessible = false
            inaccessibleReason = msg
          }
        }
      } else if (
        params.prefetchedRemoteProjects !== undefined ||
        typeof params.provider.listFlowProjects === 'function'
      ) {
        try {
          const remoteProjects =
            params.prefetchedRemoteProjects !== undefined
              ? (params.prefetchedRemoteProjects ?? [])
              : await params.provider.listFlowProjects!()
          if (remoteProjects.length > 0) {
            const exists = remoteProjects.some(
              (p) => p.id.trim().toLowerCase() === boundFlowId.toLowerCase(),
            )
            if (!exists) {
              accessible = false
              inaccessibleReason = `Projeto remoto "${boundFlowId}" não retornado pela conta Google Flow atual.`
            }
          }
        } catch {
          /* erro transitório de listagem não prova exclusão do projeto */
        }
      }

      if (!accessible) {
        return {
          status: 'remote_inaccessible',
          flowProjectId: boundFlowId,
          message: `Projeto remoto Flow "${boundFlowId}" inacessível ou excluído (${inaccessibleReason || 'não encontrado na conta atual'}).`,
        }
      }
    }

    return {
      status: 'bound',
      flowProjectId: boundFlowId,
      flowProjectTitle: binding.flowProjectTitle ?? params.expectedTitle ?? null,
      accountId: boundAccount ?? currentAccount,
      recovered,
      recoverySource,
      binding,
    }
  }

  // Caso 2: sem flowProjectId local — tentar recuperar projeto já criado remotamente pelo título exato
  const expectedTitle = params.expectedTitle?.trim() || null
  const normalizedTarget = normalizeFlowProjectTitle(expectedTitle)
  if (
    normalizedTarget &&
    (params.prefetchedRemoteProjects !== undefined || params.provider?.listFlowProjects)
  ) {
    try {
      const remoteProjects =
        params.prefetchedRemoteProjects !== undefined
          ? (params.prefetchedRemoteProjects ?? [])
          : await params.provider!.listFlowProjects!()
      const matched = remoteProjects.find((p) => {
        if (!p.id?.trim()) return false
        if (normalizeFlowProjectTitle(p.name) !== normalizedTarget) return false
        const usedByOther = persistentProductionQueueStore.findOtherRunBoundToFlowProject(
          p.id.trim(),
          params.runId,
        )
        return !usedByOther
      })
      if (matched?.id?.trim()) {
        const rec = recordCanonicalFlowProjectBinding({
          runId: params.runId,
          projectId: params.projectId,
          flowProjectId: matched.id.trim(),
          flowProjectTitle: matched.name?.trim() || expectedTitle,
          accountId: params.currentAccountId ?? null,
          reason: 'recovered_remote_project_by_title',
        })
        // Sincroniza também o grafo visual se existir
        const graphRec = aiStudioRepository.getVisualDependencyGraph(params.runId, params.ownerUserId)
        if (graphRec && !graphRec.flowProjectId) {
          aiStudioRepository.saveVisualDependencyGraph({
            ownerUserId: params.ownerUserId,
            projectId: params.projectId,
            runId: params.runId,
            graph: graphRec.graph,
            flowProjectId: matched.id.trim(),
            flowProjectTitle: matched.name?.trim() || expectedTitle || graphRec.flowProjectTitle,
          })
        }
        if (rec.recorded) {
          return {
            status: 'bound',
            flowProjectId: matched.id.trim(),
            flowProjectTitle: matched.name?.trim() || expectedTitle,
            accountId: params.currentAccountId ?? null,
            recovered: true,
            recoverySource: 'remote_title_match',
            binding: rec.binding,
          }
        }
      }
    } catch (err) {
      logger.warn('ai_studio.flow_project_binding.remote_recovery_lookup_failed', {
        runId: params.runId,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  return {
    status: 'missing_local_project',
    expectedTitle,
    message: expectedTitle
      ? `Projeto remoto Google Flow ainda não criado ou não vinculado localmente ("${expectedTitle}").`
      : 'Projeto remoto Google Flow ainda não criado ou não vinculado localmente.',
  }
}
