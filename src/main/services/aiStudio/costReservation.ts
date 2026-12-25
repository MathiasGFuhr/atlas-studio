import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { logger } from '../logging/logger'
import { withSerializedDbMutation } from './dbMutationSerializer'

type ReserveInput = Parameters<typeof aiStudioRepository.reserveCostLedgerEntry>[0]

export type CostReservationResult = { ok: true } | { ok: false; error: { code: string; message: string } }

/**
 * Reserva o custo e só devolve `ok` com a reserva gravada no disco. Sem ela, uma queda do Atlas depois do
 * envio faria a retomada pagar de novo pelo mesmo item: por isso quem recebe `ok: false` não pode enviar.
 *
 * `canReserve` roda na mesma seção serializada; ao devolver `false`, nada é reservado.
 */
export async function reserveCostBeforeDispatch(
  input: ReserveInput,
  canReserve: () => boolean = () => true,
): Promise<CostReservationResult> {
  let openedRequestId: string | null = null
  let flushFailed = false
  try {
    await withSerializedDbMutation(
      () => {
        if (!canReserve()) return
        const previous = aiStudioRepository.getCostLedgerByRequestId(input.requestId.trim())?.status
        const entry = aiStudioRepository.reserveCostLedgerEntry(input)
        // Reserva reaproveitada de um envio anterior pode ter job remoto: essa não é liberada aqui.
        if (previous !== 'reserved' && previous !== 'uncertain_needs_reconciliation') openedRequestId = entry.requestId
      },
      {
        flush: 'required',
        onFlushFailed: () => {
          flushFailed = true
          if (!openedRequestId) return
          aiStudioRepository.updateCostLedgerEntryStatus({
            requestId: openedRequestId,
            status: 'released',
            actualCredits: 0,
            actualUsd: 0,
            errorCode: 'LOCAL_PERSIST_FAILED',
          })
        },
      },
    )
    return { ok: true }
  } catch (error) {
    if (!flushFailed) throw error
    logger.error('ai_studio.cost_reservation.persist_failed', {
      requestId: input.requestId,
      toolName: input.toolName,
      error: error instanceof Error ? error.message : String(error),
    })
    return {
      ok: false,
      error: {
        code: 'LOCAL_PERSIST_FAILED',
        message: 'O Atlas não conseguiu gravar no disco, então nada foi enviado nem cobrado. Libere espaço no disco e tente de novo.',
      },
    }
  }
}
