import fs from 'node:fs'
import path from 'node:path'
import { getDb } from '../../db/database'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import { musicRepository } from '../../repositories/musicRepository'
import { musicStructureBasis } from './musicStructureReview'

// These tests exercise the steps AFTER the user's music structure confirmation.
export function seedReviewedMusicTrack(runId: string, root: string): void {
  const run = aiStudioRepository.getRun(runId)
  if (!run?.channelId) throw new Error('Test fixture requires a production with a channel')
  const trackId = `track-${runId}`
  const file = path.join(root, `${trackId}.wav`)
  fs.writeFileSync(file, Buffer.alloc(1024))
  const now = new Date().toISOString()
  getDb().prepare(
    `INSERT INTO music_tracks
      (id, project_id, channel_id, name, original_path, preview_path, duration, cut_mode, cuts_json, captions_json, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(trackId, run.projectId, run.channelId, 'Fixture.wav', file, file, 16, 'automatico',
    JSON.stringify({
      version: 2,
      cuts: [
        { id: 'c1', start: 0, end: 8, label: 'Verso 1', kind: 'vocal' },
        { id: 'c2', start: 8, end: 16, label: 'Verso 2', kind: 'vocal' },
      ],
      selectedId: null, appliedPreset: null,
    }),
    JSON.stringify([
      { start: 0, end: 8, text: 'Primeiro verso' },
      { start: 8, end: 16, text: 'Segundo verso' },
    ]), now, now,
  )
  const track = musicRepository.get(trackId)
  if (!track) throw new Error('Test fixture track was not persisted')
  aiStudioRepository.updateRunStatus(runId, {
    trackId,
    productionConfig: {
      ...run.productionConfig,
      musicStructureReview: { basis: musicStructureBasis(track), confirmedAt: now, edits: [] },
    },
  })
}
