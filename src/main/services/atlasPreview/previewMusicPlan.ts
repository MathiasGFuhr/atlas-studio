import { analyzeFlowMusic, getFlowMusicSnapshot } from '../flow/FlowMusicPlanService'

/** A mesma análise local que a produção usa: fica guardada e não se repete. Quem chega durante uma análise espera por ela. */
export async function ensurePreviewMusicPlan(projectId: string, trackId: string, signal?: AbortSignal): Promise<void> {
  while (getFlowMusicSnapshot(projectId, trackId).running && !signal?.aborted) await new Promise((resolve) => setTimeout(resolve, 1000))
  if (signal?.aborted || getFlowMusicSnapshot(projectId, trackId).plan) return
  await analyzeFlowMusic({ projectId, trackId, language: 'auto', maxCutSec: 8 }).catch(() => undefined)
}
