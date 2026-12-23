import { RunpodApiError, type RunpodClientV2, type RunpodV2Pod } from './RunpodClientV2'

/** A GPU automática deste lote acabou de vez (prazo ou parada remota); outra só com novo pedido do usuário. */
export class ManagedRunpodGoneError extends Error {}

/** Lease renovável no provedor: se Atlas/computador cair, a GPU para em até 30 minutos. */
export const RUNPOD_REMOTE_LEASE_MINUTES = 30
export function runpodHardDeadlineMs(input: { startedAtMs: number; maxMinutes: number; maxUsd: number; costPerHr: number }): number {
  const limits = [
    Number.isFinite(input.maxMinutes) && input.maxMinutes > 0 ? input.maxMinutes * 60_000 : Infinity,
    input.costPerHr > 0 && input.maxUsd > 0 ? (input.maxUsd * 0.88 / input.costPerHr) * 3_600_000 : Infinity,
  ]
  return input.startedAtMs + Math.min(...limits)
}

export function runpodLeaseStopAt(nowMs: number, hardDeadlineMs: number): string {
  const time = Math.min(nowMs + RUNPOD_REMOTE_LEASE_MINUTES * 60_000, hardDeadlineMs)
  if (time <= nowMs) throw new Error('Prazo ou orçamento de GPU esgotado.')
  return new Date(time).toISOString()
}

/** Erro de transporte ou 5xx não prova que o Pod desapareceu. */
export function isRunpodNotFound(error: unknown): boolean {
  if (error instanceof RunpodApiError) return error.status === 404
  // Compatibilidade com adaptadores legados que emitem o status textual explícito.
  return /^404(?:\b|:)|\b(?:HTTP|status|respondeu)\s+404\b/i.test(error instanceof Error ? error.message : String(error))
}

export function isDefiniteRunpodCreateRejection(error: unknown): boolean {
  if (error instanceof RunpodApiError) return [400, 401, 403, 404, 422, 429].includes(error.status)
  const message = error instanceof Error ? error.message : String(error)
  return /^(?:400|401|403|404|422|429)\b|RUNPOD_PAID_PROVISIONING_FORBIDDEN|RUNPOD_WAIT_ABORTED.*antes do despacho/i.test(message)
}

export function isRunpodTerminated(pod: RunpodV2Pod | null | undefined): boolean {
  return Boolean(pod && String(pod.status ?? '').toUpperCase() === 'TERMINATED')
}

/** DELETE/terminate aceito não equivale a encerramento confirmado; só estado final ou HTTP 404. */
export async function terminateRunpodVerified(
  client: Pick<RunpodClientV2, 'terminatePod' | 'getPod'>,
  id: string,
  options: { attempts?: number; delayMs?: number } = {},
): Promise<boolean> {
  try {
    const result = await client.terminatePod(id)
    if (isRunpodTerminated(result)) return true
  } catch (error) {
    if (isRunpodNotFound(error)) return true
    // A resposta pode ter sido perdida; consulte o provedor antes de concluir.
  }
  for (let attempt = 0; attempt < (options.attempts ?? 8); attempt += 1) {
    try {
      if (isRunpodTerminated(await client.getPod(id))) return true
    } catch (error) {
      if (isRunpodNotFound(error)) return true
    }
    if (attempt + 1 < (options.attempts ?? 8)) await new Promise((r) => setTimeout(r, options.delayMs ?? 2_000))
  }
  return false
}
