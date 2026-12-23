/** A mission is a saved goal plus a plan derived from canonical state. It never executes anything. */
import type { NeuralProductionAction, NeuralProductionPlanView, NeuralProductionProjectQuery } from './productionActions'

export const NEURAL_MISSION_STAGES = ['concept', 'visual_bible', 'references', 'storyboard', 'frames', 'broll', 'lipsync', 'timeline', 'export', 'publication'] as const
export type NeuralMissionStageId = typeof NEURAL_MISSION_STAGES[number]
export type NeuralMissionTarget = 'export' | 'publication'
export const NEURAL_MISSION_STAGE_LABELS: Record<NeuralMissionStageId, string> = {
  concept: 'Conceito', visual_bible: 'Bíblia visual', references: 'Referências', storyboard: 'Storyboard', frames: 'Frames das cenas',
  broll: 'Vídeos B-roll', lipsync: 'LipSync', timeline: 'Montagem', export: 'Exportação final', publication: 'Agenda de publicação',
}
export type NeuralMissionStageState = 'done' | 'ready' | 'blocked'
export type NeuralMissionStage = { id: NeuralMissionStageId; state: NeuralMissionStageState; reason: string
  cause?: 'previous' | 'in_progress' | 'budget' | 'paused' | 'unavailable' }
export type NeuralMissionStatus = 'completed' | 'actionable' | 'manual' | 'waiting' | 'stopped'
export type NeuralMissionNextStep = { stage: NeuralMissionStageId | null; message: string
  option: { action: NeuralProductionAction; label: string; detail: string } | null }
export type NeuralMissionPlan = { status: NeuralMissionStatus; stages: NeuralMissionStage[]; next: NeuralMissionNextStep }
export type NeuralMissionLogEntry = { at: number; stage: NeuralMissionStageId; from: NeuralMissionStageState; to: NeuralMissionStageState }
export type NeuralMission = { id: string; target: NeuralMissionTarget; note: string; createdAt: number; updatedAt: number; log: NeuralMissionLogEntry[] }
export type NeuralMissionRun = { runId: string; label: string }
export type NeuralMissionView = { projectId: string; runs: NeuralMissionRun[]; mission: NeuralMission | null; plan: NeuralMissionPlan | null
  /** Journal entries of this project whose result still needs proof. */
  pending: NeuralProductionPlanView[]; historyAvailable: boolean }
export type NeuralMissionStartInput = NeuralProductionProjectQuery & { target: NeuralMissionTarget; note: string; runId: string | null }
export type NeuralMissionEndInput = NeuralProductionProjectQuery & { missionId: string }
export type NeuralUnresolvedItem = { projectId: string; projectLabel: string; plan: NeuralProductionPlanView }
export type NeuralUnresolvedList = { items: NeuralUnresolvedItem[]; unreadableProjects: number }
export type NeuralCheckAllResult = NeuralUnresolvedList & { checked: number; resolved: number; notVerified: number }
