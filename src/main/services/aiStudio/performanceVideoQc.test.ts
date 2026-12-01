import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { runFfmpegResult } from '../audio/ffmpeg'
import { evaluateCompleteVideoQualityReport } from '../../../shared/aiStudio/videoQualityInspection'
import { inspectPerformanceVideo } from './performanceVideoQc'

/**
 * Usa o motor REAL de inspeção (FFmpeg) sobre vídeos de fixture gerados localmente.
 * Não comprova qualidade de um provedor real: comprova que o QC mede e decide corretamente.
 */
describe('QC audiovisual das performances (motor real sobre fixtures locais)', () => {
  let dir = ''
  const ff = async (args: string[]) => {
    const res = await runFfmpegResult(['-hide_banner', '-loglevel', 'error', ...args], { timeoutMs: 120_000 })
    expect(res.code, res.stderr).toBe(0)
  }

  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'atlas-perf-qc-'))
    // WAV de geração de 5 s com envelope variável (simula voz) e vídeo em movimento com o mesmo áudio.
    await ff(['-y', '-f', 'lavfi', '-i', 'sine=frequency=220:sample_rate=16000:duration=5', '-af', 'volume=0.6*abs(sin(2*PI*1.3*t)):eval=frame', path.join(dir, 'gen.wav')])
    await ff([
      '-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=5', '-i', path.join(dir, 'gen.wav'),
      '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(dir, 'moving.mp4'),
    ])
    // Vídeo congelado (imagem parada) com o mesmo áudio.
    await ff([
      '-y', '-f', 'lavfi', '-i', 'color=c=gray:s=640x360:r=24:d=5', '-i', path.join(dir, 'gen.wav'),
      '-shortest', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', path.join(dir, 'frozen.mp4'),
    ])
    // Vídeo curto demais para a janela editorial com offset.
    await ff(['-y', '-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=24:duration=2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', path.join(dir, 'short.mp4')])
  }, 120_000)

  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  const base = {
    sceneNumber: 1,
    editStartSec: 10,
    editEndSec: 14,
    genStartSec: 9.5,
    genEndSec: 14.5,
    syncOffsetSec: 0.5,
  }

  it('aprova só tecnicamente um vídeo em movimento coerente e lista os critérios NÃO avaliados', async () => {
    const res = await inspectPerformanceVideo({
      ...base,
      sceneId: 'V01',
      videoPath: path.join(dir, 'moving.mp4'),
      generationWavPath: path.join(dir, 'gen.wav'),
      framesOutputDir: dir,
    })
    expect(res.failingCodes).toEqual([])
    expect(res.decision).toBe('approved_technical')
    expect(res.report.lipSyncEvaluation.status ?? res.report.lipSyncEvaluation).not.toBe('passed')
    expect(res.report.qualityClaimsPolicy.artisticQualityEstablished).toBe(false)
    expect(res.notEvaluatedCriteria.length).toBeGreaterThan(0)
  }, 120_000)

  it('reprova vídeo congelado (imagem estática não serve como performance)', async () => {
    const res = await inspectPerformanceVideo({
      ...base,
      sceneId: 'V02',
      videoPath: path.join(dir, 'frozen.mp4'),
      generationWavPath: path.join(dir, 'gen.wav'),
      framesOutputDir: dir,
    })
    expect(res.decision).toBe('rejected_technical')
    expect(res.failingCodes).toContain('AUTOMATED_FROZEN_VIDEO_DETECTED')
  }, 120_000)

  it('tolerância de desvio de áudio = 2 quadros (83 ms a 24 fps): 80 ms passa, 90 ms reprova', () => {
    const base = {
      measurementKind: 'deterministic_automated', fileExists: true, sha256: 'x', realDurationSec: 5, nominalFps: 24,
      masterAlignment: { coversEditorialWindowWithSyncOffset: true, expectedSyncOffsetSec: 0, expectedEditDurationSec: 4, durationShortfallSec: 0, estimatedMasterTemporalDriftMs: 80 },
      temporalSignalStability: { sampledFramesCount: 8, automatedFlickerDetected: false, automatedFreezeDetected: false },
      extractedInspectionFrames: [], extractedMotionClips: [],
    }
    const codes = (drift: number) =>
      evaluateCompleteVideoQualityReport({
        sceneId: 'V', sceneNumber: 1, targetFps: 24,
        automatedMetrics: { ...base, masterAlignment: { ...base.masterAlignment, estimatedMasterTemporalDriftMs: drift } } as never,
      }).issues.map((i) => i.code)
    expect(codes(80)).not.toContain('MASTER_TEMPORAL_DRIFT_EXCEEDED')
    expect(codes(-65)).not.toContain('MASTER_TEMPORAL_DRIFT_EXCEEDED')
    expect(codes(90)).toContain('MASTER_TEMPORAL_DRIFT_EXCEEDED')
  })

  it('reprova vídeo que não cobre a janela editorial com o offset de sincronia', async () => {
    const res = await inspectPerformanceVideo({
      ...base,
      sceneId: 'V03',
      videoPath: path.join(dir, 'short.mp4'),
      generationWavPath: path.join(dir, 'gen.wav'),
      framesOutputDir: dir,
    })
    expect(res.decision).toBe('rejected_technical')
    expect(res.failingCodes).toContain('INSUFFICIENT_DURATION_FOR_MASTER_SYNC_OFFSET')
  }, 120_000)
})
