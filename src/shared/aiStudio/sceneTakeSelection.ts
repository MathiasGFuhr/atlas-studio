import { effectiveLipSyncQcStatus, type LipSyncQcEvaluation } from './lipSyncQc'
import type { AiStudioSceneAssetRecord } from './types'

export function sceneAssetLipSyncStatus(asset: AiStudioSceneAssetRecord | null | undefined) {
  const record = asset?.qcReport?.lipSyncQc as Pick<LipSyncQcEvaluation, 'status' | 'findings'> | undefined
  return record?.status ? effectiveLipSyncQcStatus(record) : 'not_evaluated'
}

/** Uma escolha travada é uma seleção explícita. Ela não modifica o resultado da revisão. */
export function selectSceneTake(
  candidates: readonly AiStudioSceneAssetRecord[],
  options: { final?: boolean; requiredEndSec?: number } = {},
): AiStudioSceneAssetRecord | null {
  const ordered = [...candidates].sort((a, b) => b.version - a.version)
  const covers = (asset: AiStudioSceneAssetRecord) => options.requiredEndSec == null ||
    (asset.durationSec != null && asset.durationSec + 0.001 >= options.requiredEndSec)
  const locked = ordered.find((a) => a.lockedByHuman)
  if (locked) {
    if (!covers(locked) || (options.final && locked.approvalStatus !== 'approved')) return null
    return locked
  }
  return ordered.find((a) => a.approvalStatus === 'approved' && covers(a)) ??
    (options.final ? null : ordered.find((a) => a.approvalStatus === 'pending' && covers(a)) ?? null)
}
