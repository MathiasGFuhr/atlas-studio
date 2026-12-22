import path from 'node:path'
import type { AudioExportFormat, Mp3Bitrate } from '../../../shared/audio/audioExport'
import { buildFfmpegExportArgs } from '../../../shared/audio/audioExport'
import { numberedExportName, sanitizeExportName } from '../../../shared/audio/audioCutService'
import { runFfmpeg } from './ffmpeg'
import { musicRepository } from '../../repositories/musicRepository'
import { musicIntelligenceRepository } from '../musicIntelligence/MusicIntelligenceRepository'
import { exportSegmentsSampleExact } from '../musicIntelligence/AudioSegmentExportValidator'

export async function exportMusicSegment(input: {
  id: string
  start: number
  end: number
  targetPath: string
  format: AudioExportFormat
  bitrate?: Mp3Bitrate
  startSample?: number
  endSample?: number
  sampleRate?: number
  applyFade?: boolean
  /** Opcional: substitui o arquivo de origem (ex.: stem vocal isolado `vocals.wav` para LipSync). */
  sourcePathOverride?: string
}): Promise<string> {
  const track = musicRepository.get(input.id)
  if (!track) throw new Error('Música não encontrada')
  const args = buildFfmpegExportArgs({
    sourcePath: input.sourcePathOverride || track.originalPath,
    targetPath: input.targetPath,
    start: input.start,
    end: input.end,
    format: input.format,
    bitrate: input.bitrate,
    startSample: input.startSample,
    endSample: input.endSample,
    sampleRate: input.sampleRate,
    applyFade: input.applyFade,
  })
  await runFfmpeg(args)
  return input.targetPath
}

export async function exportMusicSegments(input: {
  id: string
  directory: string
  format: AudioExportFormat
  bitrate?: Mp3Bitrate
  cuts: Array<{ start: number; end: number; label: string; startSample?: number; endSample?: number }>
}): Promise<string[]> {
  const track = musicRepository.get(input.id)
  if (!track) throw new Error('Música não encontrada')

  const report = musicIntelligenceRepository.getReport(track.id)
  const sr = report?.audio.sampleRate
  if (report && sr && input.cuts.length === report.segments.length) {
    const matchesReport = input.cuts.every((cut, i) => {
      const seg = report.segments[i]
      if (!seg) return false
      return (
        Math.abs(cut.start - seg.startSample / sr) < 0.08 &&
        Math.abs(cut.end - seg.endSample / sr) < 0.08
      )
    })
    if (matchesReport) {
      const { files } = await exportSegmentsSampleExact({
        originalPath: track.originalPath,
        format: input.format,
        bitrate: input.bitrate,
        applyFade: false,
        verifyPcmReconstruction: input.format === 'wav',
        segments: report.segments.map((seg, index) => ({
          index: index + 1,
          startSample: seg.startSample,
          endSample: seg.endSample,
          sampleRate: sr,
          targetPath: path.join(
            input.directory,
            numberedExportName(
              index + 1,
              sanitizeExportName(input.cuts[index]?.label || seg.label, `Corte ${index + 1}`),
              input.format,
            ),
          ),
        })),
      })
      return files
    }
  }

  const saved: string[] = []
  for (let index = 0; index < input.cuts.length; index += 1) {
    const cut = input.cuts[index]!
    const filename = numberedExportName(index + 1, sanitizeExportName(cut.label, `Corte ${index + 1}`), input.format)
    const targetPath = path.join(input.directory, filename)
    saved.push(
      await exportMusicSegment({
        id: input.id,
        start: cut.start,
        end: cut.end,
        targetPath,
        format: input.format,
        bitrate: input.bitrate,
        startSample: cut.startSample,
        endSample: cut.endSample,
        sampleRate: sr,
      }),
    )
  }
  return saved
}
