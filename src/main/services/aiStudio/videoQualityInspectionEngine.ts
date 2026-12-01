import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  buildMandatoryVideoInspectionPlanTimestamps,
  buildMotionInspectionSegmentsPlan,
  computeRgbSequenceStabilityMetrics,
  evaluateCompleteVideoQualityReport,
  type AutomatedVideoTechnicalMetrics,
  type CompleteVideoQualityInspectionReport,
  type LipSyncEvaluationRecord,
  type StructuredMultimodalVideoAssessment,
} from '../../../shared/aiStudio/videoQualityInspection'
import { probeAudioDuration } from '../audio/audioProbe'
import { runFfmpegResult } from '../audio/ffmpeg'
import { extractAudioWav, extractKeyframe, extractRgbSequence, probeVideo } from '../media/ffmpegVideo'

function computePcm16MonoRmsEnvelope(wavBuf: Buffer, windowSec = 0.04): number[] {
  if (wavBuf.length < 44 || wavBuf.subarray(0, 4).toString('ascii') !== 'RIFF') return []
  let offset = 12
  let sampleRate = 16000
  let channels = 1
  let dataStart = 44
  let dataBytes = wavBuf.length - 44

  while (offset + 8 <= wavBuf.length) {
    const id = wavBuf.subarray(offset, offset + 4).toString('ascii')
    const size = wavBuf.readUInt32LE(offset + 4)
    const start = offset + 8
    if (id === 'fmt ' && start + 16 <= wavBuf.length) {
      channels = Math.max(1, wavBuf.readUInt16LE(start + 2))
      sampleRate = Math.max(1000, wavBuf.readUInt32LE(start + 4))
    } else if (id === 'data') {
      dataStart = start
      dataBytes = Math.min(size, wavBuf.length - start)
      break
    }
    offset = start + size + (size % 2)
  }

  const samplesPerFrame = channels
  const bytesPerFrame = samplesPerFrame * 2
  const totalFrames = Math.floor(dataBytes / bytesPerFrame)
  const framesPerWindow = Math.max(1, Math.round(sampleRate * windowSec))
  const out: number[] = []

  for (let f = 0; f < totalFrames; f += framesPerWindow) {
    const limit = Math.min(totalFrames, f + framesPerWindow)
    let sumSq = 0
    let count = 0
    for (let i = f; i < limit; i += 1) {
      const bytePos = dataStart + i * bytesPerFrame
      if (bytePos + 2 > wavBuf.length) break
      const s = wavBuf.readInt16LE(bytePos) / 32768
      sumSq += s * s
      count += 1
    }
    out.push(count > 0 ? Math.sqrt(sumSq / count) : 0)
  }
  return out
}

/**
 * Estima correlação Pearson e deslocamento temporal (ms) entre o envelope RMS do áudio do vídeo gerado
 * e o corte correspondente do áudio master (`03_scene_03_gen.wav`).
 */
export function estimateEnvelopeCorrelationAndDriftMs(
  videoRms: number[],
  referenceRms: number[],
  windowSec = 0.04,
  maxLagWindows = 6,
): { correlation: number | null; driftMs: number | null } {
  const n = Math.min(videoRms.length, referenceRms.length)
  if (n < 8) return { correlation: null, driftMs: null }

  const pearsonAtLag = (lag: number): number => {
    let sumX = 0
    let sumY = 0
    let count = 0
    for (let i = 0; i < n; i += 1) {
      const j = i + lag
      if (j < 0 || j >= referenceRms.length || i >= videoRms.length) continue
      sumX += videoRms[i]!
      sumY += referenceRms[j]!
      count += 1
    }
    if (count < 6) return 0
    const meanX = sumX / count
    const meanY = sumY / count
    let num = 0
    let denX = 0
    let denY = 0
    for (let i = 0; i < n; i += 1) {
      const j = i + lag
      if (j < 0 || j >= referenceRms.length || i >= videoRms.length) continue
      const dx = videoRms[i]! - meanX
      const dy = referenceRms[j]! - meanY
      num += dx * dy
      denX += dx * dx
      denY += dy * dy
    }
    const denom = Math.sqrt(denX * denY)
    return denom > 1e-9 ? num / denom : 0
  }

  let bestLag = 0
  let bestCorr = -2
  for (let lag = -maxLagWindows; lag <= maxLagWindows; lag += 1) {
    const c = pearsonAtLag(lag)
    if (c > bestCorr) {
      bestCorr = c
      bestLag = lag
    }
  }

  return {
    correlation: Number(bestCorr.toFixed(4)),
    driftMs: Number((bestLag * windowSec * 1000).toFixed(1)),
  }
}

function pickTopVocalPeakOffsetsSec(
  rms: number[],
  windowSec: number,
  minSec: number,
  maxSec: number,
  maxPeaks = 2,
): number[] {
  const candidates: Array<{ t: number; v: number }> = []
  for (let i = 1; i + 1 < rms.length; i += 1) {
    const t = i * windowSec
    if (t < minSec + 0.3 || t > maxSec - 0.3) continue
    const v = rms[i]!
    if (v >= rms[i - 1]! && v >= rms[i + 1]! && v > 0.03) {
      candidates.push({ t, v })
    }
  }
  candidates.sort((a, b) => b.v - a.v)
  const chosen: number[] = []
  for (const c of candidates) {
    if (chosen.every((existing) => Math.abs(existing - c.t) >= 0.9)) {
      chosen.push(Number(c.t.toFixed(3)))
      if (chosen.length >= maxPeaks) break
    }
  }
  return chosen.sort((a, b) => a - b)
}

/**
 * Executa a inspeção automatizada real de um arquivo de vídeo gerado (PoC-4C / Veo3 / LTX-2.3):
 * 1. Lê duração real, FPS, resolução, presença de áudio e SHA-256.
 * 2. Amostra sequência RGB ao longo de todo o vídeo para detectar flickering e quadros congelados.
 * 3. Compara envelope acústico contra o corte WAV do master para medir deslocamento temporal (ms).
 * 4. Extrai obrigatoriamente quadros reais em início, 25%, meio (50%), 75%, final e picos vocais
 *    para inspeção visual multimodal (nunca avaliando apenas pelo 1º frame!).
 */
export async function runAutomatedVideoInspectionOnFile(input: {
  sceneId: string
  sceneNumber: number
  videoPath: string
  framesOutputDir: string
  referenceGenWavPath?: string | null
  expectedGenStartSec: number
  expectedGenEndSec: number
  expectedEditStartSec: number
  expectedEditEndSec: number
  expectedSyncOffsetSec: number
  targetFps?: number
  subjectiveAiAssessment?: StructuredMultimodalVideoAssessment | null
  /** Resultado de avaliador especializado de lipsync (ex.: SyncNet) ou revisão humana; ausente = `not_evaluated`. */
  lipSyncEvaluation?: LipSyncEvaluationRecord | null
}): Promise<CompleteVideoQualityInspectionReport> {
  const resolvedVideo = path.resolve(input.videoPath)
  const buf = await fs.promises.readFile(resolvedVideo)
  const sha256 = crypto.createHash('sha256').update(buf).digest('hex')
  const probe = await probeVideo(resolvedVideo)

  const tempWork = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'atlas-vid-qc-'))
  try {
    const rgbRawPath = path.join(tempWork, 'sample.rgb')
    const sampleInterval = Math.max(0.75, Math.min(1.0, probe.duration / 10))
    const rgbSample = await extractRgbSequence({
      sourcePath: resolvedVideo,
      outputPath: rgbRawPath,
      duration: probe.duration,
      interval: sampleInterval,
    })
    const stability = computeRgbSequenceStabilityMetrics({
      timesSec: rgbSample.times,
      rgbBuffer: rgbSample.buffer,
      frameSizeBytes: rgbSample.frameSize,
    })

    let audioDurationSec: number | null = null
    let masterCorrelation: number | null = null
    let masterDriftMs: number | null = null
    let vocalPeaksSec: number[] = []

    if (probe.hasAudio) {
      const extractedVideoWav = path.join(tempWork, 'video_audio_16k.wav')
      await extractAudioWav(resolvedVideo, extractedVideoWav)
      audioDurationSec = await probeAudioDuration(extractedVideoWav)
      const videoWavBuf = await fs.promises.readFile(extractedVideoWav)
      const videoRms = computePcm16MonoRmsEnvelope(videoWavBuf, 0.04)

      const editDur = Number((input.expectedEditEndSec - input.expectedEditStartSec).toFixed(3))
      vocalPeaksSec = pickTopVocalPeakOffsetsSec(
        videoRms,
        0.04,
        input.expectedSyncOffsetSec,
        input.expectedSyncOffsetSec + editDur,
        2,
      )

      if (input.referenceGenWavPath && fs.existsSync(input.referenceGenWavPath)) {
        const ref16kWav = path.join(tempWork, 'ref_gen_16k.wav')
        await extractAudioWav(input.referenceGenWavPath, ref16kWav)
        const refWavBuf = await fs.promises.readFile(ref16kWav)
        // Desvio com resolução de 10 ms (janelas de 40 ms só mediam em degraus de 40 ms).
        const refRmsFine = computePcm16MonoRmsEnvelope(refWavBuf, 0.01)
        const videoRmsFine = computePcm16MonoRmsEnvelope(videoWavBuf, 0.01)
        const drift = estimateEnvelopeCorrelationAndDriftMs(videoRmsFine, refRmsFine, 0.01, 30)
        masterCorrelation = drift.correlation
        masterDriftMs = drift.driftMs
      }
    }

    const expectedGenDurationSec = Number(
      (input.expectedGenEndSec - input.expectedGenStartSec).toFixed(3),
    )
    const expectedEditDurationSec = Number(
      (input.expectedEditEndSec - input.expectedEditStartSec).toFixed(3),
    )
    const requiredVideoSpan = input.expectedSyncOffsetSec + expectedEditDurationSec
    const shortfall = Math.max(0, Number((requiredVideoSpan - probe.duration).toFixed(3)))
    const coversEditorialWindowWithSyncOffset = probe.duration >= requiredVideoSpan - 0.04

    const framePlan = buildMandatoryVideoInspectionPlanTimestamps({
      videoDurationSec: probe.duration,
      syncOffsetSec: input.expectedSyncOffsetSec,
      editDurationSec: expectedEditDurationSec,
      masterEditStartSec: input.expectedEditStartSec,
      vocalPeakOffsetsInClipSec: vocalPeaksSec,
    })

    await fs.promises.mkdir(input.framesOutputDir, { recursive: true })
    const extractedInspectionFrames: AutomatedVideoTechnicalMetrics['extractedInspectionFrames'] = []
    for (const [idx, item] of framePlan.entries()) {
      const outFramePath = path.join(
        input.framesOutputDir,
        `${input.sceneId}_f${String(idx + 1).padStart(2, '0')}_${item.role}_${item.timestampSec.toFixed(2)}s.jpg`,
      )
      await extractKeyframe({
        sourcePath: resolvedVideo,
        outputPath: outFramePath,
        atSeconds: item.timestampSec,
      })
      const fBuf = await fs.promises.readFile(outFramePath)
      extractedInspectionFrames.push({
        role: item.role,
        timestampSec: item.timestampSec,
        masterTimestampSec: item.masterTimestampSec,
        framePath: outFramePath,
        sha256: crypto.createHash('sha256').update(fBuf).digest('hex'),
      })
    }

    const motionPlan = buildMotionInspectionSegmentsPlan({
      videoDurationSec: probe.duration,
      syncOffsetSec: input.expectedSyncOffsetSec,
      editDurationSec: expectedEditDurationSec,
    })
    const extractedMotionClips: AutomatedVideoTechnicalMetrics['extractedMotionClips'] = []
    for (const seg of motionPlan) {
      const clipPath = path.join(
        input.framesOutputDir,
        `${input.sceneId}_${seg.role}_${seg.startSec.toFixed(2)}-${seg.endSec.toFixed(2)}s.mp4`,
      )
      await runFfmpegResult(
        [
          '-y',
          '-ss',
          String(seg.startSec),
          '-i',
          resolvedVideo,
          '-t',
          String(Number((seg.endSec - seg.startSec).toFixed(3))),
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-crf',
          '18',
          '-pix_fmt',
          'yuv420p',
          ...(probe.hasAudio ? ['-c:a', 'aac', '-b:a', '192k'] : ['-an']),
          clipPath,
        ],
        {
          timeoutMs: 60_000,
          timeoutMessage: 'Tempo limite extraindo trecho de vídeo em movimento para inspeção.',
          failMessage: 'Falha ao extrair trecho de vídeo em movimento para inspeção.',
        },
      )
      const clipBuf = await fs.promises.readFile(clipPath)
      extractedMotionClips.push({
        role: seg.role,
        startSec: seg.startSec,
        endSec: seg.endSec,
        clipPath,
        sha256: crypto.createHash('sha256').update(clipBuf).digest('hex'),
      })
    }

    const targetFps = input.targetFps ?? 24
    const automatedMetrics: AutomatedVideoTechnicalMetrics = {
      measurementKind: 'deterministic_automated',
      fileExists: true,
      sha256,
      fileSizeBytes: buf.length,
      width: probe.width,
      height: probe.height,
      aspectRatioLabel:
        probe.width > 0 && probe.height > 0
          ? `${probe.width}x${probe.height}`
          : 'unknown',
      realDurationSec: Number(probe.duration.toFixed(3)),
      nominalFps: probe.fps,
      estimatedTotalFrames: Math.round(probe.duration * probe.fps),
      fpsDriftFromTarget: Number((probe.fps - targetFps).toFixed(3)),
      hasAudioStream: probe.hasAudio,
      audioDurationSec: audioDurationSec != null ? Number(audioDurationSec.toFixed(3)) : null,
      audioVideoDurationDeltaSec:
        audioDurationSec != null ? Number((probe.duration - audioDurationSec).toFixed(3)) : null,
      masterAlignment: {
        audioAlignmentOnly: true,
        expectedGenStartSec: input.expectedGenStartSec,
        expectedGenEndSec: input.expectedGenEndSec,
        expectedGenDurationSec,
        expectedEditStartSec: input.expectedEditStartSec,
        expectedEditEndSec: input.expectedEditEndSec,
        expectedEditDurationSec,
        expectedSyncOffsetSec: input.expectedSyncOffsetSec,
        coversEditorialWindowWithSyncOffset,
        durationShortfallSec: shortfall,
        masterEnvelopeCorrelation: masterCorrelation,
        estimatedMasterTemporalDriftMs: masterDriftMs,
      },
      temporalSignalStability: {
        sampledFramesCount: stability.sampledFramesCount,
        sampledTimestampsSec: rgbSample.times,
        frameMeanLumaSeries: stability.frameMeanLumaSeries,
        maxFrameToFrameLumaJump: stability.maxFrameToFrameLumaJump,
        alternatingFlickerIndex: stability.alternatingFlickerIndex,
        frozenFrameRatio: stability.frozenFrameRatio,
        automatedFlickerDetected: stability.automatedFlickerDetected,
        automatedFreezeDetected: stability.automatedFreezeDetected,
      },
      extractedInspectionFrames,
      extractedMotionClips,
    }

    return evaluateCompleteVideoQualityReport({
      sceneId: input.sceneId,
      sceneNumber: input.sceneNumber,
      targetFps,
      automatedMetrics,
      subjectiveAiAssessment: input.subjectiveAiAssessment ?? null,
      lipSyncEvaluation: input.lipSyncEvaluation ?? null,
    })
  } finally {
    await fs.promises.rm(tempWork, { recursive: true, force: true }).catch(() => undefined)
  }
}
