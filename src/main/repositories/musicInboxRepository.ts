import { randomUUID } from 'node:crypto'
import { getDb } from '../db/database'
import type { MusicInboxStatus } from '../../shared/musicInbox'

type Row = {
  id: string
  channel_id: string
  project_id: string
  track_id: string
  duration: number
  file_path: string
  file_size: number
  status: MusicInboxStatus
  created_at: string
  done_at: string | null
}

export type MusicInboxRecord = {
  id: string
  channelId: string
  projectId: string
  trackId: string
  duration: number
  filePath: string
  fileSize: number
  status: MusicInboxStatus
  createdAt: string
  doneAt: string | null
}

const map = (row: Row): MusicInboxRecord => ({
  id: row.id,
  channelId: row.channel_id,
  projectId: row.project_id,
  trackId: row.track_id,
  duration: Number(row.duration) || 0,
  filePath: row.file_path,
  fileSize: Number(row.file_size),
  status: row.status,
  createdAt: row.created_at,
  doneAt: row.done_at,
})

export const musicInboxRepository = {
  list(): MusicInboxRecord[] {
    return (getDb().prepare('SELECT * FROM music_inbox ORDER BY created_at DESC').all() as Row[]).map(map)
  },

  create(input: {
    channelId: string
    projectId: string
    trackId: string
    duration: number
    filePath: string
    fileSize: number
  }): void {
    getDb()
      .prepare(
        `INSERT INTO music_inbox (id, channel_id, project_id, track_id, duration, file_path, file_size, status, created_at, done_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'todo', ?, NULL)`,
      )
      .run(randomUUID(), input.channelId, input.projectId, input.trackId, input.duration, input.filePath, input.fileSize, new Date().toISOString())
  },

  setStatus(id: string, status: MusicInboxStatus, filePath: string): void {
    getDb()
      .prepare('UPDATE music_inbox SET status = ?, file_path = ?, done_at = ? WHERE id = ?')
      .run(status, filePath, status === 'done' ? new Date().toISOString() : null, id)
  },
}
