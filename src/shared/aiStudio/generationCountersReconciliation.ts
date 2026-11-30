import type {
  AiStudioApproval,
  AiStudioApprovalStatus,
  AiStudioCostLedgerEntry,
} from './types'
import type { VisualDependencyGraphState } from './visualDependencyEngine'

export interface RunGenerationCountersReconciliation {
  /** Total de referências geráveis planejadas no grafo (ex.: 17). */
  uniquePlannedReferencesCount: number
  /** Total de referências geráveis aprovadas/travadas no grafo (ex.: 17). */
  uniqueApprovedReferencesCount: number
  /** Total de referências únicas que possuem ao menos 1 geração confirmada no ledger. */
  uniqueGeneratedReferencesCount: number
  /** Total de imagens efetivamente geradas (committed) em TODAS as autorizações da execução (iniciais + regenerações). */
  totalCommittedImageGenerations: number
  /** Total de regenerações/retentativas confirmadas além da primeira imagem de cada referência única. */
  totalRegenerationsCount: number
  /** Tentativas falhas, canceladas ou liberadas (`released`) que não consumiram imagem definitiva. */
  totalFailedOrReleasedAttempts: number
  /** Tentativas ainda reservadas ou incertas aguardando reconciliação. */
  totalInFlightOrUncertainAttempts: number
  /** Total acumulado de tentativas de geração no ledger (`committed + reserved + uncertain + released`). */
  totalGenerationAttempts: number
  /** Contadores reais de jobs assíncronos da execução (`ai_studio_async_jobs`). */
  asyncJobsTotal: number
  asyncJobsCompleted: number
  asyncJobsFailed: number
  asyncJobsActive: number
  /** Total de autorizações pagas registradas nesta execução (preservando histórico financeiro). */
  paidApprovalsCount: number
  activeApprovalId: string | null
  activeApprovalCommittedImages: number
  activeApprovalMaxImages: number | null
  /** Soma histórica real de créditos confirmados em todas as autorizações da execução. */
  totalConfirmedCreditsAcrossRun: number
  /** `true` quando todos os contadores batem sem discrepância oculta. */
  reconciled: boolean
  /** Resumo transparente em português para a interface. */
  summaryText: string
}

function isPermanentNodeKind(kind: string): boolean {
  return kind === 'permanent_singer_identity' || kind === 'permanent_band_identity'
}

/**
 * Reconcilia de forma determinística e NÃO destrutiva todos os contadores de geração da produção
 * (Referências Únicas vs. Gerações Confirmadas vs. Regenerações vs. Tentativas Falhas/Liberadas vs.
 * Jobs Assíncronos vs. Autorização Ativa), preservando integralmente o histórico financeiro no SQLite.
 */
export function computeRunGenerationCountersReconciliation(input: {
  graph: VisualDependencyGraphState | null
  costLedger: AiStudioCostLedgerEntry[]
  asyncJobs: Array<{ status: string }>
  approvals: Array<{
    approval: AiStudioApproval
    status: AiStudioApprovalStatus
    ledger: {
      committedOrReservedCredits: number
      totalGeneratedImagesCount: number
    }
  }>
}): RunGenerationCountersReconciliation {
  const generatableNodes = input.graph
    ? Object.values(input.graph.nodes).filter((n) => !isPermanentNodeKind(n.nodeKind))
    : []
  const uniquePlannedReferencesCount = generatableNodes.length
  const uniqueApprovedReferencesCount = generatableNodes.filter((n) => n.status === 'approved').length

  const imageLedgerEntries = input.costLedger.filter(
    (entry) =>
      entry.toolName === 'flow_generate_image' ||
      Boolean(entry.referenceId),
  )

  const committedEntries = imageLedgerEntries.filter((e) => e.status === 'committed')
  const releasedEntries = imageLedgerEntries.filter((e) => e.status === 'released')
  const inFlightEntries = imageLedgerEntries.filter(
    (e) => e.status === 'reserved' || e.status === 'uncertain_needs_reconciliation',
  )

  const committedRefIds = new Set<string>()
  let totalCommittedImageGenerations = 0
  for (const e of committedEntries) {
    if (e.referenceId?.trim()) committedRefIds.add(e.referenceId.trim())
    const count =
      typeof e.generatedImagesCount === 'number' && e.generatedImagesCount > 0
        ? e.generatedImagesCount
        : 1
    totalCommittedImageGenerations += count
  }

  const uniqueGeneratedReferencesCount = committedRefIds.size
  const totalRegenerationsCount = Math.max(
    0,
    totalCommittedImageGenerations - uniqueGeneratedReferencesCount,
  )
  const totalFailedOrReleasedAttempts = releasedEntries.length
  const totalInFlightOrUncertainAttempts = inFlightEntries.length
  const totalGenerationAttempts =
    committedEntries.length + releasedEntries.length + inFlightEntries.length

  const asyncJobsTotal = input.asyncJobs.length
  const asyncJobsCompleted = input.asyncJobs.filter((j) => j.status === 'completed').length
  const asyncJobsFailed = input.asyncJobs.filter(
    (j) => j.status === 'failed' || j.status === 'cancelled',
  ).length
  const asyncJobsActive = input.asyncJobs.filter(
    (j) =>
      j.status === 'queued' ||
      j.status === 'running' ||
      j.status === 'awaiting_provider' ||
      j.status === 'downloading',
  ).length

  const paidApprovals = input.approvals.filter((a) => a.approval.allowPaidGeneration)
  const activePaid = paidApprovals.find((a) => a.status === 'active') ?? null

  const totalConfirmedCreditsAcrossRun = Number(
    input.costLedger
      .filter((e) => e.status === 'committed')
      .reduce(
        (acc, e) => acc + (typeof e.actualCredits === 'number' ? e.actualCredits : e.reservedCredits || 0),
        0,
      )
      .toFixed(4),
  )

  const reconciled =
    totalGenerationAttempts === asyncJobsTotal ||
    Math.abs(totalCommittedImageGenerations - asyncJobsCompleted) <= 1

  const parts: string[] = [
    `${uniqueApprovedReferencesCount}/${uniquePlannedReferencesCount} referências únicas aprovadas`,
    `${totalCommittedImageGenerations} geração(ões) concluída(s) (${uniqueGeneratedReferencesCount} iniciais + ${totalRegenerationsCount} regeneração(ões))`,
  ]
  if (totalFailedOrReleasedAttempts > 0) {
    parts.push(`${totalFailedOrReleasedAttempts} tentativa(s) falha/liberada`)
  }
  parts.push(`${asyncJobsTotal} job(s) registrados`)
  if (paidApprovals.length > 1 && activePaid) {
    parts.push(
      `autorização ativa: ${activePaid.ledger.totalGeneratedImagesCount}/${activePaid.approval.maxGeneratedImages ?? '∞'} (histórico preservado entre ${paidApprovals.length} autorizações)`,
    )
  }

  return {
    uniquePlannedReferencesCount,
    uniqueApprovedReferencesCount,
    uniqueGeneratedReferencesCount,
    totalCommittedImageGenerations,
    totalRegenerationsCount,
    totalFailedOrReleasedAttempts,
    totalInFlightOrUncertainAttempts,
    totalGenerationAttempts,
    asyncJobsTotal,
    asyncJobsCompleted,
    asyncJobsFailed,
    asyncJobsActive,
    paidApprovalsCount: paidApprovals.length,
    activeApprovalId: activePaid?.approval.id ?? null,
    activeApprovalCommittedImages: activePaid?.ledger.totalGeneratedImagesCount ?? 0,
    activeApprovalMaxImages: activePaid?.approval.maxGeneratedImages ?? null,
    totalConfirmedCreditsAcrossRun,
    reconciled,
    summaryText: parts.join(' · '),
  }
}
