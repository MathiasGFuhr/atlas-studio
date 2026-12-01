import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { LIPSYNC_QC_ACTIVE_PROFILE, type LipSyncQcEvaluation } from '../../../shared/aiStudio/lipSyncQc'
import { LipSyncQcQueue, type LipSyncQcJob } from './LipSyncQcQueue'
import { checkLipSyncQcAvailability, resolveLipSyncQcRuntime, runLipSyncWorker } from './lipSyncQcRuntime'

vi.mock('electron', () => ({ app: { isPackaged: false } }))

/**
 * Integração REAL (opcional): worker Python + MediaPipe + StableSyncNet ONNX sobre uma performance LTX-2.5 real.
 *   ATLAS_REAL_LIPSYNC_QC=1 npx vitest run src/main/services/lipsyncQc/lipSyncQcRealClip.test.ts
 * Requer o ambiente instalado em %LOCALAPPDATA%\AtlasStudio\lipsync-qc e os clipes do piloto.
 */
const AMORTE = 'C:/Projetos/AtlasStudio-Piloto/producoes/A Morte Perdeu o Trono'
const VIDEO = `${AMORTE}/07_Videos/V01_lipsync_v1.mp4`
const AUDIO = `${AMORTE}/01_Audio/04_scene_04_gen.wav`
const OTHER_AUDIO = `${AMORTE}/01_Audio/09_scene_09_gen.wav`
const enabled = process.env.ATLAS_REAL_LIPSYNC_QC === '1'

describe.runIf(enabled)('Atlas LipSync QC — clipe real (opcional)', () => {
  it(
    'mede sincronização parcial sobre o WAV original, reprova o WAV trocado e reusa a medição',
    async () => {
      expect(checkLipSyncQcAvailability().available).toBe(true)
      expect([VIDEO, AUDIO, OTHER_AUDIO].every((file) => fs.existsSync(file))).toBe(true)
      const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lsqc-real-'))
      const results: Array<{ job: LipSyncQcJob; ev: LipSyncQcEvaluation }> = []
      let workerRuns = 0
      const q = new LipSyncQcQueue({
        stateDir,
        profile: LIPSYNC_QC_ACTIVE_PROFILE,
        mode: 'observe',
        resolveRuntime: resolveLipSyncQcRuntime,
        runner: async (req, opts) => {
          workerRuns += 1
          return runLipSyncWorker(req, opts)
        },
        onResult: (job, ev) => {
          results.push({ job, ev })
        },
      })
      const base = { projectId: 'amorte', runId: 'r', sceneId: 'V01', sceneNumber: 4, assetVersion: 1, referenceAudioOffsetSec: 0, videoModel: 'ltx-2.5' }
      q.enqueue({ ...base, assetId: 'real-correct', videoPath: VIDEO, referenceAudioPath: AUDIO })
      q.enqueue({ ...base, assetId: 'real-other', videoPath: VIDEO, referenceAudioPath: OTHER_AUDIO })
      q.enqueue({ ...base, assetId: 'real-correct-again', videoPath: VIDEO, referenceAudioPath: AUDIO })
      await q.idle()

      const by = (id: string) => results.find((r) => r.job.assetId === id)!.ev
      expect(by('real-correct').status).toBe('partial_sync')
      expect(by('real-correct').metrics?.globalPeakOffsetFrames).toBeGreaterThanOrEqual(0)
      expect(by('real-other').status).toBe('rejected')
      expect(by('real-correct-again').status).toBe('partial_sync')
      expect(workerRuns).toBe(2) // terceiro job veio do cache (mesmo hash de vídeo + áudio)
      fs.rmSync(stateDir, { recursive: true, force: true })
    },
    15 * 60_000,
  )
})
