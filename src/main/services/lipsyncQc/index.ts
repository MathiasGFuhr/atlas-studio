import path from 'node:path'
import {
  LIPSYNC_QC_ACTIVE_PROFILE,
  type LipSyncQcAssetRecord,
  type LipSyncQcEvaluation,
  type LipSyncQcMode,
} from '../../../shared/aiStudio/lipSyncQc'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { getUserDataPath } from '../../paths'
import { withSerializedDbMutation } from '../aiStudio/dbMutationSerializer'
import { logger } from '../logging/logger'
import { LipSyncQcQueue, type LipSyncQcJob, type LipSyncQcJobInput } from './LipSyncQcQueue'

export { checkLipSyncQcAvailability } from './lipSyncQcRuntime'
export type { LipSyncQcJobInput } from './LipSyncQcQueue'


/**
 * Modo vigente. `enforce` só é aceito quando o perfil ativo foi validado em conjunto separado; caso contrário o
 * avaliador fica em observação (registra sem bloquear a produção).
 */
export function resolveLipSyncQcMode(): LipSyncQcMode {
  const wanted = process.env.ATLAS_LIPSYNC_QC_MODE?.trim().toLowerCase()
  if (wanted === 'enforce' && LIPSYNC_QC_ACTIVE_PROFILE.enforcementValidated) return 'enforce'
  return 'observe'
}

async function writeAssetRecord(assetId: string, record: LipSyncQcAssetRecord): Promise<void> {
  await withSerializedDbMutation(() => {
    const current = aiStudioRepository.getSceneAsset(assetId)
    if (!current) return
    const qc = (current.qcReport as Record<string, unknown> | null) ?? {}
    const enforceReject = record.queueState === 'done' && record.mode === 'enforce' && record.status === 'rejected'
    aiStudioRepository.updateSceneAssetReview({
      assetId,
      // Em `enforce`, falha comprovada de lipsync reprova mesmo com visual aprovado (nota visual não compensa).
      approvalStatus: enforceReject && !current.lockedByHuman ? 'rejected' : undefined,
      qcReport: { ...qc, lipSyncQc: record },
    })
  })
}

let singleton: LipSyncQcQueue | null = null

export function getLipSyncQcQueue(): LipSyncQcQueue {
  if (singleton) return singleton
  const mode = resolveLipSyncQcMode()
  singleton = new LipSyncQcQueue({
    stateDir: path.join(getUserDataPath(), 'lipsync-qc'),
    profile: LIPSYNC_QC_ACTIVE_PROFILE,
    mode,
    onStateChange: (job: LipSyncQcJob, state) =>
      writeAssetRecord(job.assetId, { status: 'not_evaluated', queueState: state, updatedAtIso: new Date().toISOString(), mode }),
    onResult: async (job: LipSyncQcJob, evaluation: LipSyncQcEvaluation) => {
      await writeAssetRecord(job.assetId, { ...evaluation, queueState: 'done', updatedAtIso: new Date().toISOString() })
      logger.info('lipsync_qc.evaluated', {
        projectId: job.projectId,
        sceneId: job.sceneId,
        assetId: job.assetId,
        version: job.assetVersion,
        status: evaluation.status,
        wouldRejectInEnforce: evaluation.wouldRejectInEnforce,
        mode: evaluation.mode,
        profileId: evaluation.profileId,
        prominence: evaluation.metrics?.globalProminence ?? null,
        offsetVsBaselineMs: evaluation.metrics?.offsetVsBaselineMs ?? null,
        seconds: evaluation.timingsSec?.total ?? null,
      })
    },
  })
  return singleton
}

/** Enfileira a avaliação de uma performance vocal recém-baixada. Nunca lança nem bloqueia o chamador. */
export function enqueueLipSyncQc(job: LipSyncQcJobInput): boolean {
  try {
    return getLipSyncQcQueue().enqueue(job)
  } catch (err) {
    logger.warn('lipsync_qc.enqueue_failed', { assetId: job.assetId, error: err instanceof Error ? err.message : String(err) })
    return false
  }
}
