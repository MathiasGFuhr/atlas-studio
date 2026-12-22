import type { PlannedMusicCut } from './aiStudio/cutPlanner'
import type { AiStudioIntervalClass } from './aiStudio/types'
import type { PreviewCaption } from './atlasPreview/captions'
import type { FlowBatchImportEntry } from './flowVideo'

export type FlowMusicTiming = { trackId: string; planId: string; cutNumber: number; startSec: number; endSec: number; intervalClass: AiStudioIntervalClass }
export type FlowMusicPlan = {
  id: string; projectId: string; trackId: string; trackName: string; durationSec: number
  cuts: PlannedMusicCut[]; captions?: PreviewCaption[]; bpm: number | null; language: string; maxCutSec: number; sourceFingerprint: string; createdAt: string
  modelUsed: string; detail: string | null; sampleRate?: number; qcWarning?: string | null
}
export type FlowMusicRequest = { projectId: string; trackId: string; language: string; maxCutSec: number }
export type FlowMusicSnapshot = { plan: FlowMusicPlan | null; running: boolean; progress: string | null; percent: number | null; error: string | null }
export const MUSIC_INTERVAL_LABELS: Record<AiStudioIntervalClass, string> = {
  lead_vocal: 'Voz principal', spoken: 'Fala', choir: 'Coro', vocalization: 'Vocalização', instrumental: 'Instrumental',
  breath: 'Respiração', pause: 'Pausa', silence_ambience: 'Ambiência', transition: 'Transição', mixed: 'Misto', uncertain: 'Revisar',
}

export function validFlowMusicTiming(value: unknown): value is FlowMusicTiming {
  if (!value || typeof value !== 'object') return false
  const t = value as FlowMusicTiming
  return typeof t.trackId === 'string' && !!t.trackId && typeof t.planId === 'string' && !!t.planId &&
    Number.isInteger(t.cutNumber) && t.cutNumber >= 1 && Number.isFinite(t.startSec) && Number.isFinite(t.endSec) &&
    t.startSec >= 0 && t.endSec > t.startSec && Object.prototype.hasOwnProperty.call(MUSIC_INTERVAL_LABELS, t.intervalClass)
}

/** Preserve editorial timing independently of the model's discrete generation duration. */
export function musicPlanEntries(plan: FlowMusicPlan, mode: 'image_only' | 'direct_video', prompts: string[], firstSceneNumber = 1): FlowBatchImportEntry[] {
  return plan.cuts.map((cut, i) => {
    const prompt = (prompts[i] ?? '').trim()
    if (!prompt) throw new Error(`Escreva um prompt para o corte ${i + 1}.`)
    if (mode === 'direct_video' && cut.editDurationSec > 8.001) throw new Error('Há cortes maiores que 8 segundos. Analise novamente com limite menor.')
    return {
      sceneNumber: firstSceneNumber + i, mode,
      ...(mode === 'image_only' ? { imagePrompt: prompt } : { videoPrompt: prompt, durationSec: 8 }),
      musicTiming: { trackId: plan.trackId, planId: plan.id, cutNumber: cut.sceneNumber, startSec: cut.editStartSec, endSec: cut.editEndSec, intervalClass: cut.intervalClass },
      refOverrides: { selectionMode: 'exact', includeIds: [], excludeIds: [], snapshots: {} },
    }
  })
}
