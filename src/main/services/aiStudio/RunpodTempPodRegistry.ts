import { isRunpodNotFound } from '../comfy/runpod/runpodLifecycleSafety'
import { flushDatabasePersist, getDb } from '../../db/database'
import { logger } from '../logging/logger'
import { isTemporaryPilotPodName } from '../../../shared/aiStudio/ltx23Provisioning'
import type { RunpodV2Pod } from '../comfy/runpod/RunpodClientV2'

/**
 * Registro persistente dos Pods temporários do Atlas (Missão 3 — proteção contra recursos órfãos).
 *
 * Ciclo: `recordCreating` (ANTES do createPod, com nome único) → `markRunning` (ID retornado) →
 * `heartbeat` (a cada cena/etapa) → `markFinished` (encerramento verificado). Se o Atlas cair no meio do
 * lote, o registro sobrevive no SQLite e `recoverOrphans` encerra o Pod na próxima abertura.
 *
 * Propriedade comprovada = linha neste registro + nome exato + prefixo temporário do Atlas (+ ID, quando
 * conhecido). Pods manuais, Pods de outros perfis e qualquer Pod sem registro nunca são tocados.
 */

export type RunpodTempPodState =
  | 'creating'
  | 'running'
  | 'terminating'
  | 'terminated'
  | 'orphan_terminated'
  | 'never_created'
  | 'termination_failed'

const OPEN_STATES: RunpodTempPodState[] = ['creating', 'running', 'terminating', 'termination_failed']

export type RunpodTempPodRecord = {
  podName: string
  podId: string | null
  ownerUserId: string
  projectId: string | null
  runId: string | null
  batchRequestId: string | null
  gpuType: string | null
  costPerHr: number | null
  state: RunpodTempPodState
  jobs: string[]
  atlasPid: number | null
  createdAt: string
  lastActivityAt: string
  expiresAt: string
  finishedAt: string | null
  estimatedUsd: number
  detail: string
}

/** Cliente mínimo usado na recuperação (permite testes sem rede). */
export type RunpodTempPodClient = {
  getPod(id: string): Promise<RunpodV2Pod>
  listPods(): Promise<RunpodV2Pod[]>
  terminatePod(id: string): Promise<unknown>
}

function mapRow(r: Record<string, unknown>): RunpodTempPodRecord {
  let jobs: string[] = []
  try {
    const parsed = JSON.parse(String(r.jobs_json ?? '[]'))
    if (Array.isArray(parsed)) jobs = parsed.map(String)
  } catch {
    jobs = []
  }
  return {
    podName: String(r.pod_name),
    podId: r.pod_id == null ? null : String(r.pod_id),
    ownerUserId: String(r.owner_user_id ?? 'local_default'),
    projectId: r.project_id == null ? null : String(r.project_id),
    runId: r.run_id == null ? null : String(r.run_id),
    batchRequestId: r.batch_request_id == null ? null : String(r.batch_request_id),
    gpuType: r.gpu_type == null ? null : String(r.gpu_type),
    costPerHr: r.cost_per_hr == null ? null : Number(r.cost_per_hr),
    state: String(r.state) as RunpodTempPodState,
    jobs,
    atlasPid: r.atlas_pid == null ? null : Number(r.atlas_pid),
    createdAt: String(r.created_at),
    lastActivityAt: String(r.last_activity_at),
    expiresAt: String(r.expires_at),
    finishedAt: r.finished_at == null ? null : String(r.finished_at),
    estimatedUsd: Number(r.estimated_usd ?? 0),
    detail: String(r.detail ?? ''),
  }
}

function isPodGone(pod: RunpodV2Pod | null): boolean {
  if (!pod) return true
  const status = String(pod.status ?? '').toUpperCase()
  return status === 'TERMINATED'
}

const isNotFoundError = isRunpodNotFound

export class RunpodTempPodRegistry {
  constructor(private readonly now: () => number = () => Date.now()) {}

  private iso(ms = this.now()): string {
    return new Date(ms).toISOString()
  }

  get(podName: string): RunpodTempPodRecord | null {
    const row = getDb()
      .prepare('SELECT * FROM ai_studio_runpod_temp_pods WHERE pod_name = ?')
      .get(podName) as Record<string, unknown> | undefined
    return row ? mapRow(row) : null
  }

  getByPodId(podId: string): RunpodTempPodRecord | null {
    const row = getDb()
      .prepare('SELECT * FROM ai_studio_runpod_temp_pods WHERE pod_id = ?')
      .get(podId) as Record<string, unknown> | undefined
    return row ? mapRow(row) : null
  }

  listOpen(): RunpodTempPodRecord[] {
    const placeholders = OPEN_STATES.map(() => '?').join(', ')
    const rows = getDb()
      .prepare(`SELECT * FROM ai_studio_runpod_temp_pods WHERE state IN (${placeholders}) ORDER BY created_at ASC`)
      .all(...OPEN_STATES) as Array<Record<string, unknown>>
    return rows.map(mapRow)
  }

  /**
   * Grava a intenção ANTES de chamar createPod: se o Atlas cair durante a criação, o nome único identifica o Pod.
   * Lança `LOCAL_PERSIST_FAILED` se ela não chegar ao disco; quem chama não pode contratar a GPU.
   */
  recordCreating(input: {
    podName: string
    ownerUserId: string
    projectId: string | null
    runId: string | null
    batchRequestId: string | null
    gpuType?: string | null
    costPerHr?: number | null
    maxLifetimeMinutes: number
  }): RunpodTempPodRecord {
    if (!isTemporaryPilotPodName(input.podName)) {
      throw new Error(`Nome de Pod temporário inválido para o registro do Atlas: ${input.podName}`)
    }
    const nowMs = this.now()
    const alreadyRecorded = this.get(input.podName) != null
    getDb()
      .prepare(
        `INSERT INTO ai_studio_runpod_temp_pods (
           pod_name, pod_id, owner_user_id, project_id, run_id, batch_request_id, gpu_type, cost_per_hr,
           state, jobs_json, atlas_pid, created_at, last_activity_at, expires_at, detail
         ) VALUES (?, NULL, ?, ?, ?, ?, ?, ?, 'creating', '[]', ?, ?, ?, ?, '')
         ON CONFLICT(pod_name) DO NOTHING`,
      )
      .run(
        input.podName,
        input.ownerUserId,
        input.projectId,
        input.runId,
        input.batchRequestId,
        input.gpuType ?? null,
        input.costPerHr ?? null,
        process.pid,
        this.iso(nowMs),
        this.iso(nowMs),
        this.iso(nowMs + Math.max(1, input.maxLifetimeMinutes) * 60_000),
      )
    // Precisa estar no disco antes do gasto: é o que permite reconhecer o Pod após uma queda.
    try {
      flushDatabasePersist()
    } catch (error) {
      logger.error('ai_studio.runpod_temp_pod.persist_failed', {
        podName: input.podName,
        error: error instanceof Error ? error.message : String(error),
      })
      // Um registro anterior com o mesmo nome pode ter Pod real: esse continua aberto para a reconciliação.
      if (!alreadyRecorded) this.markNeverCreated(input.podName, 'Registro não gravado no disco; GPU não contratada.')
      throw new Error(
        'LOCAL_PERSIST_FAILED: o Atlas não conseguiu gravar no disco, então nenhuma GPU foi contratada. Libere espaço no disco e tente de novo.',
      )
    }
    return this.get(input.podName)!
  }

  markRunning(podName: string, input: { podId: string; gpuType?: string | null; costPerHr?: number | null }): void {
    getDb()
      .prepare(
        `UPDATE ai_studio_runpod_temp_pods
         SET pod_id = ?, gpu_type = COALESCE(?, gpu_type), cost_per_hr = COALESCE(?, cost_per_hr),
             state = 'running', last_activity_at = ?
         WHERE pod_name = ?`,
      )
      .run(input.podId, input.gpuType ?? null, input.costPerHr ?? null, this.iso(), podName)
  }

  /** O createPod falhou: nenhum Pod existe com este nome. */
  markNeverCreated(podName: string, detail: string): void {
    getDb()
      .prepare(
        `UPDATE ai_studio_runpod_temp_pods SET state = 'never_created', finished_at = ?, detail = ?
         WHERE pod_name = ? AND pod_id IS NULL AND state = 'creating'`,
      )
      .run(this.iso(), detail.slice(0, 500), podName)
  }

  /** A chamada POST pode ter sido efetivada sem resposta. Preserva a intenção para reconciliação pelo nome. */
  markCreationUncertain(podName: string, detail: string): void {
    getDb().prepare(
      `UPDATE ai_studio_runpod_temp_pods SET detail = ?, last_activity_at = ?
       WHERE pod_name = ? AND pod_id IS NULL AND state = 'creating'`,
    ).run(('Criação incerta: ' + detail).slice(0, 500), this.iso(), podName)
  }

  heartbeat(podId: string, jobRef?: string | null): void {
    const rec = this.getByPodId(podId)
    if (!rec) return
    const jobs = jobRef && !rec.jobs.includes(jobRef) ? [...rec.jobs, jobRef] : rec.jobs
    const elapsedHr = Math.max(0, (this.now() - Date.parse(rec.createdAt)) / 3_600_000)
    const estimatedUsd = rec.costPerHr != null ? Number((elapsedHr * rec.costPerHr).toFixed(4)) : rec.estimatedUsd
    getDb()
      .prepare(
        `UPDATE ai_studio_runpod_temp_pods SET last_activity_at = ?, jobs_json = ?, estimated_usd = ? WHERE pod_id = ?`,
      )
      .run(this.iso(), JSON.stringify(jobs), estimatedUsd, podId)
  }

  /**
   * Estende com segurança o prazo de vida de um Pod temporário quando ele é reaproveitado
   * legitimamente pelo próximo projeto compatível na fila global ComfyUI, respeitando um
   * teto absoluto de vida total (`maxTotalLifetimeMinutes`, padrão 360 min) para manter a
   * proteção contra Pods órfãos/esquecidos.
   */
  extendLifetimeForReuse(
    podId: string,
    input: {
      nextBatchRequestId: string
      nextProjectId?: string | null
      nextRunId?: string | null
      extraMinutes: number
      maxTotalLifetimeMinutes?: number
    },
  ): RunpodTempPodRecord | null {
    const rec = this.getByPodId(podId)
    if (!rec || rec.state !== 'running') return null
    const nowMs = this.now()
    const createdMs = Date.parse(rec.createdAt) || nowMs
    const maxTotalMin = Math.max(60, Math.min(720, Math.floor(input.maxTotalLifetimeMinutes ?? 360)))
    const absoluteCapMs = createdMs + maxTotalMin * 60_000
    const currentExpiresMs = Date.parse(rec.expiresAt) || nowMs
    const proposedMs = Math.max(currentExpiresMs, nowMs + Math.max(10, input.extraMinutes) * 60_000)
    const nextExpiresMs = Math.min(absoluteCapMs, proposedMs)
    const jobs = rec.jobs.includes(input.nextBatchRequestId) ? rec.jobs : [...rec.jobs, input.nextBatchRequestId]
    const elapsedHr = Math.max(0, (nowMs - createdMs) / 3_600_000)
    const estimatedUsd = rec.costPerHr != null ? Number((elapsedHr * rec.costPerHr).toFixed(4)) : rec.estimatedUsd
    getDb()
      .prepare(
        `UPDATE ai_studio_runpod_temp_pods
         SET last_activity_at = ?, expires_at = ?, jobs_json = ?, estimated_usd = ?,
             detail = ?
         WHERE pod_id = ?`,
      )
      .run(
        this.iso(nowMs),
        this.iso(nextExpiresMs),
        JSON.stringify(jobs),
        estimatedUsd,
        `Reaproveitado pela fila multiprojeto (${jobs.length} lote(s); último: ${input.nextBatchRequestId})`.slice(0, 500),
        podId,
      )
    return this.getByPodId(podId)
  }

  markFinished(podId: string, input: { verified: boolean; detail: string; orphan?: boolean }): void {
    const nowMs = this.now()
    const nowIso = this.iso(nowMs)
    const rec = this.getByPodId(podId)
    let estimatedUsd = rec?.estimatedUsd ?? 0
    if (rec && rec.costPerHr != null && Number.isFinite(rec.costPerHr) && rec.costPerHr > 0) {
      const createdMs = Date.parse(rec.createdAt)
      if (Number.isFinite(createdMs)) {
        const elapsedHr = Math.max(0, (nowMs - createdMs) / 3_600_000)
        const computed = Number((elapsedHr * rec.costPerHr).toFixed(4))
        estimatedUsd = Math.max(estimatedUsd, computed)
      }
    }
    const state: RunpodTempPodState = input.verified
      ? input.orphan
        ? 'orphan_terminated'
        : 'terminated'
      : 'termination_failed'
    getDb()
      .prepare(
        `UPDATE ai_studio_runpod_temp_pods
         SET state = ?, finished_at = ?, detail = ?, last_activity_at = ?, estimated_usd = ?
         WHERE pod_id = ?`,
      )
      .run(state, input.verified ? nowIso : null, input.detail.slice(0, 500), nowIso, estimatedUsd, podId)
  }

  markFinishedByPodName(
    podName: string,
    input: { podId?: string | null; verified: boolean; detail: string; orphan?: boolean },
  ): void {
    const nowMs = this.now()
    const nowIso = this.iso(nowMs)
    const rec = this.get(podName)
    let estimatedUsd = rec?.estimatedUsd ?? 0
    if (rec && rec.costPerHr != null && Number.isFinite(rec.costPerHr) && rec.costPerHr > 0) {
      const createdMs = Date.parse(rec.createdAt)
      if (Number.isFinite(createdMs)) {
        const elapsedHr = Math.max(0, (nowMs - createdMs) / 3_600_000)
        const computed = Number((elapsedHr * rec.costPerHr).toFixed(4))
        estimatedUsd = Math.max(estimatedUsd, computed)
      }
    }
    const state: RunpodTempPodState = input.verified
      ? input.orphan
        ? 'orphan_terminated'
        : 'terminated'
      : 'termination_failed'
    getDb()
      .prepare(
        `UPDATE ai_studio_runpod_temp_pods
         SET pod_id = COALESCE(?, pod_id), state = ?, finished_at = ?, detail = ?, last_activity_at = ?, estimated_usd = ?
         WHERE pod_name = ?`,
      )
      .run(
        input.podId ?? null,
        state,
        input.verified ? nowIso : null,
        input.detail.slice(0, 500),
        nowIso,
        estimatedUsd,
        podName,
      )
  }

  /** Soma o custo estimado acumulado (em USD) de todos os Pods temporários registrados para uma produção. */
  sumEstimatedUsdByRunId(runId: string): { totalEstimatedUsd: number; podCount: number; openPodCount: number } {
    try {
      const rows = getDb()
        .prepare(
          `SELECT state, cost_per_hr, created_at, estimated_usd
           FROM ai_studio_runpod_temp_pods
           WHERE run_id = ? AND state != 'never_created'`,
        )
        .all(runId) as Array<{
        state: string
        cost_per_hr: number | null
        created_at: string
        estimated_usd: number | null
      }>
      const nowMs = this.now()
      let total = 0
      let openPodCount = 0
      for (const row of rows) {
        const isOpen = row.state === 'creating' || row.state === 'running' || row.state === 'termination_failed'
        if (isOpen) openPodCount += 1
        let usd = Number(row.estimated_usd ?? 0)
        if (isOpen && row.cost_per_hr != null && Number.isFinite(row.cost_per_hr) && row.cost_per_hr > 0) {
          const createdMs = Date.parse(row.created_at)
          if (Number.isFinite(createdMs)) {
            const elapsedHr = Math.max(0, (nowMs - createdMs) / 3_600_000)
            usd = Math.max(usd, Number((elapsedHr * row.cost_per_hr).toFixed(4)))
          }
        }
        total += usd
      }
      return {
        totalEstimatedUsd: Number(total.toFixed(4)),
        podCount: rows.length,
        openPodCount,
      }
    } catch {
      return { totalEstimatedUsd: 0, podCount: 0, openPodCount: 0 }
    }
  }

  /**
   * Encerra Pods temporários abertos cuja propriedade está comprovada por este registro.
   * - `boot`: nenhum lote deste perfil está rodando (instância única por perfil) → todo Pod aberto é órfão.
   * - `expired`: só Pods cujo prazo máximo de vida passou (proteção periódica independente do lote).
   * `isPodInUse` permite ao chamador proteger Pods de um lote ativo no processo atual.
   */
  async recoverOrphans(input: {
    client: RunpodTempPodClient
    reason: 'boot' | 'expired'
    isPodInUse?: (podId: string) => boolean
    verifyAttempts?: number
    verifyDelayMs?: number
  }): Promise<Array<{ podName: string; podId: string | null; outcome: string }>> {
    const results: Array<{ podName: string; podId: string | null; outcome: string }> = []
    const nowMs = this.now()
    for (const rec of this.listOpen()) {
      const uncertain = rec.state === 'creating' && !rec.podId && rec.detail.startsWith('Criação incerta:')
      const recentUncertain = uncertain && nowMs - Date.parse(rec.lastActivityAt) < 2 * 60_000
      if (recentUncertain) continue
      if (input.reason === 'expired' && !uncertain && rec.state !== 'termination_failed' && Date.parse(rec.expiresAt) > nowMs) continue
      if (rec.podId && input.isPodInUse?.(rec.podId)) continue
      if (!isTemporaryPilotPodName(rec.podName)) {
        results.push({ podName: rec.podName, podId: rec.podId, outcome: 'skipped_not_temporary_name' })
        continue
      }

      // Resolve o Pod remoto: pelo ID registrado ou, se o Atlas caiu durante a criação, pelo nome exato e único.
      let remote: RunpodV2Pod | null = null
      try {
        if (rec.podId) {
          remote = await input.client.getPod(rec.podId).catch((err) => {
            if (isNotFoundError(err)) return null
            throw err
          })
        } else {
          const all = await input.client.listPods()
          const matches = all.filter((p) => String(p.name ?? '').trim() === rec.podName)
          if (matches.length > 1) {
            results.push({ podName: rec.podName, podId: null, outcome: 'skipped_ambiguous_name' })
            continue
          }
          remote = matches[0] ?? null
          if (remote) this.markRunning(rec.podName, { podId: remote.id })
        }
      } catch (err) {
        logger.warn('ai_studio.runpod_temp_pod.recover_lookup_failed', {
          podName: rec.podName,
          error: err instanceof Error ? err.message : String(err),
        })
        results.push({ podName: rec.podName, podId: rec.podId, outcome: 'lookup_failed_kept_for_retry' })
        continue
      }

      if (isPodGone(remote)) {
        if (rec.podId || remote) {
          this.markFinished((remote?.id ?? rec.podId)!, { verified: true, detail: 'Pod já inexistente/encerrado na RunPod.' })
        } else {
          this.markNeverCreated(rec.podName, 'Nenhum Pod com este nome existe na RunPod (criação não concluída).')
        }
        results.push({ podName: rec.podName, podId: remote?.id ?? rec.podId, outcome: 'already_gone' })
        continue
      }

      const pod = remote!
      // Propriedade: o nome remoto precisa ser exatamente o registrado.
      if (String(pod.name ?? '').trim() !== rec.podName) {
        results.push({ podName: rec.podName, podId: pod.id, outcome: 'skipped_name_mismatch' })
        continue
      }

      try {
        await input.client.terminatePod(pod.id)
        let verified = false
        const attempts = input.verifyAttempts ?? 8
        for (let i = 0; i < attempts; i += 1) {
          const after = await input.client.getPod(pod.id).catch((err) => (isNotFoundError(err) ? null : pod))
          if (isPodGone(after)) {
            verified = true
            break
          }
          await new Promise((r) => setTimeout(r, input.verifyDelayMs ?? 2_000))
        }
        const detail = verified
          ? `Pod temporário órfão ${rec.podName} (${pod.id}) encerrado na recuperação (${input.reason}).`
          : `Encerramento do Pod órfão ${rec.podName} (${pod.id}) solicitado, ainda não confirmado (${input.reason}).`
        this.markFinished(pod.id, { verified, detail, orphan: true })
        logger.warn('ai_studio.runpod_temp_pod.orphan_terminated', {
          podName: rec.podName,
          podId: pod.id,
          reason: input.reason,
          verified,
          runId: rec.runId,
        })
        results.push({ podName: rec.podName, podId: pod.id, outcome: verified ? 'orphan_terminated' : 'termination_unverified' })
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        this.markFinished(pod.id, { verified: false, detail: `Falha ao encerrar Pod órfão: ${msg}` })
        results.push({ podName: rec.podName, podId: pod.id, outcome: 'termination_failed' })
      }
    }
    return results
  }
}

export const defaultRunpodTempPodRegistry = new RunpodTempPodRegistry()
