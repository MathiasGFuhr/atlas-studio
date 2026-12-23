/** One mission per owner and project in app_settings, like the chat history: same canonical database and backups,
 * no migration, and a lost or edited value can never authorize anything because every plan is re-derived. */
import { getDb, requestDatabasePersistSoon } from '../../db/database'
import { boundedText, isNeuralProductionId } from '../../../shared/neural/actions/common'
import type { NeuralProductionScope } from '../../../shared/neural/productionActions'
import { NEURAL_MISSION_STAGES, type NeuralMission, type NeuralMissionStageId, type NeuralMissionStageState } from '../../../shared/neural/missions'

export type StoredMission = NeuralMission & { ownerUserId: string; projectId: string; runId: string
  observed: Partial<Record<NeuralMissionStageId, NeuralMissionStageState>> }
const MAX_LOG = 30, MAX_BYTES = 16_384
const STATES = ['done', 'ready', 'blocked']
const key = (s: NeuralProductionScope) => `neural_mission:v1:${encodeURIComponent(s.ownerUserId)}:${encodeURIComponent(s.projectId)}`
const isStage = (x: unknown) => (NEURAL_MISSION_STAGES as readonly unknown[]).includes(x)
const isTime = (x: unknown) => Number.isSafeInteger(x) && (x as number) > 0

export function readMission(scope: NeuralProductionScope): StoredMission | null {
  const value = getDb().prepare('SELECT value FROM app_settings WHERE key = ?').get(key(scope))?.value
  if (typeof value !== 'string' || value.length > MAX_BYTES) return null
  try {
    const m = JSON.parse(value) as StoredMission
    const valid = m && m.ownerUserId === scope.ownerUserId && m.projectId === scope.projectId && isNeuralProductionId(m.id) && isNeuralProductionId(m.runId) &&
      (m.target === 'export' || m.target === 'publication') && boundedText(m.note, 300) && isTime(m.createdAt) && isTime(m.updatedAt) &&
      Array.isArray(m.log) && m.log.length <= MAX_LOG && m.log.every(e => e && isTime(e.at) && isStage(e.stage) && STATES.includes(e.from) && STATES.includes(e.to)) &&
      !!m.observed && typeof m.observed === 'object' && Object.entries(m.observed).every(([k, v]) => isStage(k) && STATES.includes(v))
    return valid ? m : null
  } catch { return null }
}
export function writeMission(scope: NeuralProductionScope, mission: StoredMission): void {
  if (mission.ownerUserId !== scope.ownerUserId || mission.projectId !== scope.projectId) throw Error('Missão de outro projeto.')
  const db = getDb()
  db.prepare('INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key(scope), JSON.stringify({ ...mission, log: mission.log.slice(-MAX_LOG) }))
  if (!requestDatabasePersistSoon()) db.persist()
}
export function removeMission(scope: NeuralProductionScope, missionId: string): void {
  if (readMission(scope)?.id !== missionId) throw Error('Esta missão não é mais a atual do projeto.')
  const db = getDb()
  db.prepare('DELETE FROM app_settings WHERE key = ?').run(key(scope))
  if (!requestDatabasePersistSoon()) db.persist()
}
