import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LipSyncRef } from '../../../shared/lipSyncRefs'

const mocks = vi.hoisted(() => ({
  track: null as Record<string, unknown> | null,
  report: null as Record<string, unknown> | null,
  createdRefs: [] as Array<Record<string, unknown>>,
  watcherNotified: [] as Array<string | null | undefined>,
}))

vi.mock('../../repositories/musicRepository', () => ({
  musicRepository: {
    get: () => mocks.track,
  },
}))

vi.mock('../musicIntelligence/MusicIntelligenceRepository', () => ({
  musicIntelligenceRepository: {
    getReport: () => mocks.report,
  },
}))

vi.mock('./AudioExportService', () => ({
  exportMusicSegment: vi.fn(async ({ targetPath }: { targetPath: string }) => {
    fs.writeFileSync(targetPath, Buffer.from('fake-wav'))
    return targetPath
  }),
}))

vi.mock('../musicIntelligence/AudioSegmentExportValidator', () => ({
  exportSegmentsSampleExact: vi.fn(async ({ segments }: { segments: Array<{ targetPath: string }> }) => {
    for (const seg of segments) {
      fs.writeFileSync(seg.targetPath, Buffer.from('fake-wav'))
    }
    return { files: segments.map((s) => s.targetPath) }
  }),
}))

vi.mock('../../repositories/lipSyncRefRepository', () => ({
  lipSyncRefRepository: {
    create: vi.fn((input: Record<string, unknown>) => {
      const ref: Partial<LipSyncRef> = {
        id: `ref-${mocks.createdRefs.length + 1}`,
        projectId: String(input.projectId ?? ''),
        label: String(input.label ?? ''),
        lyrics: String(input.lyrics ?? ''),
        subject: (input.subject as LipSyncRef['subject']) ?? 'singer',
        imagePath: '',
        audioPath: '',
      }
      mocks.createdRefs.push(ref)
      return ref
    }),
    setAudio: vi.fn(async (id: string, audioPath: string) => {
      const found = mocks.createdRefs.find((r) => r.id === id)
      if (found) found.audioPath = audioPath
      return found ?? null
    }),
  },
}))

vi.mock('../editor/editorComfyIngest', () => ({
  seedEditorForMusicProject: vi.fn(async () => undefined),
}))

vi.mock('../storage/lipSyncFolderWatcher', () => ({
  lipSyncSceneImageWatcher: {
    notifyProjectChanged: (projectId?: string | null) => mocks.watcherNotified.push(projectId),
  },
}))

import { exportMusicCutsToLipSync } from './exportMusicCutsToLipSync'

let tempDir = ''

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-cuts-lipsync-'))
  mocks.createdRefs = []
  mocks.watcherNotified = []
  mocks.track = {
    id: 'track-1',
    projectId: 'proj-1',
    originalPath: path.join(tempDir, 'master.wav'),
    captions: [],
    cuts: [],
  }
  mocks.report = {
    audio: { sampleRate: 44100 },
    segments: [
      {
        id: 'seg-1',
        type: 'BAND',
        subtype: 'INSTRUMENTAL_INTRO',
        requiresReview: false,
        reviewReasons: [],
        lyrics: '',
        lipSync: { eligible: false, subject: 'band', requiresChoirContext: false },
      },
      {
        id: 'seg-2',
        type: 'VOCAL',
        subtype: 'UNKNOWN_VOCAL',
        requiresReview: true,
        reviewReasons: ['Baixa confiança vocal'],
        lyrics: 'Glória ao Rei',
        lipSync: { eligible: false, subject: 'singer', requiresChoirContext: false },
      },
      {
        id: 'seg-3',
        type: 'VOCAL',
        subtype: 'CHOIR_ONLY',
        requiresReview: true,
        reviewReasons: ['Coral'],
        lyrics: 'Aleluia',
        lipSync: { eligible: false, subject: 'band', requiresChoirContext: true },
      },
    ],
  }
})

afterEach(() => {
  try {
    fs.rmSync(tempDir, { recursive: true, force: true })
  } catch {
    /* melhor esforço */
  }
})

describe('exportMusicCutsToLipSync — envia todos os cortes sem retenção por revisão', () => {
  it('envia cortes marcados com requiresReview e roteia canto (UNKNOWN_VOCAL) para singer e banda/coral para band', async () => {
    const result = await exportMusicCutsToLipSync({
      trackId: 'track-1',
      directory: tempDir,
      cuts: [
        { id: 'seg-1', start: 0, end: 1.6, label: 'Trecho 1 · INTRO', kind: 'banda', subtype: 'INSTRUMENTAL_INTRO' },
        {
          id: 'seg-2',
          start: 1.6,
          end: 5.845,
          label: 'Trecho 2 · INTRO',
          kind: 'canto',
          subtype: 'UNKNOWN_VOCAL',
          requiresReview: true,
        },
        {
          id: 'seg-3',
          start: 5.845,
          end: 9.2,
          label: 'Trecho 3 · CORAL',
          kind: 'canto',
          subtype: 'CHOIR_ONLY',
          requiresReview: true,
        },
      ],
    })

    expect(result.skippedReviewSegments).toEqual([])
    expect(result.refs).toHaveLength(3)
    expect(result.files).toHaveLength(3)
    expect(result.routedVocalCount).toBe(1)
    expect(result.routedBandOrChoirCount).toBe(2)
    expect(mocks.createdRefs.map((r) => r.subject)).toEqual(['band', 'singer', 'band'])
    expect(mocks.watcherNotified).toContain('proj-1')
  })
})
