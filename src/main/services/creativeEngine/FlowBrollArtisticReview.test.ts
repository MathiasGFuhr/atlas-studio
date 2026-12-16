import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { expect, it, vi } from 'vitest'
import type { CinematicBrollExpansionRequestRecord } from '../../../shared/creativeEngine/cinematicExpansion'
import type { AiStudioStructuredStepRunner } from '../aiStudio/AiStudioStructuredAiRouter'
import { runFfmpegResult } from '../audio/ffmpeg'
import { FlowBrollArtisticReview } from './FlowBrollArtisticReview'

vi.mock('../../repositories/editorRepository', () => ({ editorRepository: { getProject: () => null } }))
vi.mock('../../repositories/settingsRepository', () => ({ settingsRepository: { get: () => ({ defaultEditingDirectorProvider: 'codex' }) } }))
vi.mock('./CinematicExpansionStore', () => ({ defaultCinematicExpansionStore: { getSession: () => null } }))

it('revisa quadros do vídeo com o provedor escolhido e retém o take quando a evidência visual é insuficiente', async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-broll-frames-'))
  try {
    const video = path.join(directory, 'take.mp4')
    await runFfmpegResult(['-y', '-f', 'lavfi', '-i', 'testsrc2=size=160x90:rate=24:duration=2', '-c:v', 'libx264', video])
    const request = {
      editorProjectId: 'e1', creativeSessionId: 's1', musicalSection: 'Solo de guitarra',
      artisticPurpose: 'Detalhe das mãos durante o solo', creativeRationale: 'Plano próximo entre dois takes do palco',
      suggestedTimestampSec: 30.5, desiredTimelineDurationSec: 1.8,
    } as CinematicBrollExpansionRequestRecord
    let attachmentsCount = 5
    let anatomyStable = false
    const runStructuredStep = vi.fn<AiStudioStructuredStepRunner['runStructuredStep']>(async (options) => {
      expect(options.provider).toBe('codex')
      expect(options.prompt).toContain('30.50 s')
      expect(options.imagePaths).toHaveLength(5)
      expect(options.imagePaths?.every((file) => fs.statSync(file).size > 100)).toBe(true)
      return {
        data: {
          checks: {
            relevanceToSong: true, naturalMotion: true, temporalConsistency: true, visualBibleCoherence: true,
            characterAndAnatomyStable: anatomyStable, noOutOfSyncMouthing: true, originalRelativeToExisting: true,
          },
          issues: anatomyStable ? [] : ['Dedos deformados no plano próximo'],
          replanHint: 'Preservar a anatomia da mão no solo.',
        },
        provenance: {
          provider: 'codex', requestedModel: null, canonicalModel: null, effort: null, durationMs: 1,
          modality: 'cli-exec', stageId: 'visual_qc', executedAt: new Date().toISOString(), imagesAttachedCount: attachmentsCount,
        },
      }
    })
    const reviewer = new FlowBrollArtisticReview({ runStructuredStep })
    const input = {
      kind: 'video' as const, mediaPath: video, request,
      technicalMetrics: {
        durationSec: 2, fileIntegrityOk: true, width: 160, height: 90, fps: 24,
        hasBlackFrames: false, hasFrozenFrames: false, meanLuma: 45, blurScore: null, motionDetected: true,
      },
    }
    expect(await reviewer.evaluateMedia(input)).toMatchObject({ state: 'rejected', issues: ['Dedos deformados no plano próximo'] })
    anatomyStable = true
    expect(await reviewer.evaluateMedia(input)).toMatchObject({ state: 'approved' })
    attachmentsCount = 0
    expect(await reviewer.evaluateMedia(input)).toMatchObject({ state: 'inconclusive' })
  } finally {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})
