export type AudioExportFormat = 'mp3' | 'wav' | 'flac'
export type Mp3Bitrate = 192 | 256 | 320

export interface AudioExportOptions {
  sourcePath: string
  targetPath: string
  start: number
  end: number
  format: AudioExportFormat
  bitrate?: Mp3Bitrate
  /** Quando fornecidos, usa `atrim=start_sample:end_sample` com precisão exata em samples (sem drift de seek). */
  startSample?: number
  endSample?: number
  sampleRate?: number
  /** Fades curtos de conforto. Obrigatório `false` em arquivos destinados ao LipSync! */
  applyFade?: boolean
}

export function buildFfmpegExportArgs(options: AudioExportOptions): string[] {
  const codec =
    options.format === 'wav'
      ? ['-c:a', 'pcm_s16le']
      : options.format === 'flac'
        ? ['-c:a', 'flac']
        : ['-c:a', 'libmp3lame', '-b:a', `${options.bitrate ?? 320}k`]

  const useExactSamples =
    options.startSample != null &&
    options.endSample != null &&
    Number.isInteger(options.startSample) &&
    Number.isInteger(options.endSample) &&
    options.endSample > options.startSample

  if (useExactSamples) {
    const startSample = Math.max(0, options.startSample!)
    const endSample = Math.max(startSample + 1, options.endSample!)
    const sr = options.sampleRate && options.sampleRate > 0 ? options.sampleRate : 44100
    const duration = (endSample - startSample) / sr
    const filters = [`atrim=start_sample=${startSample}:end_sample=${endSample}`, 'asetpts=PTS-STARTPTS']
    if (options.applyFade === true && duration > 0.08) {
      const fadeOutStart = Math.max(0, duration - 0.05)
      filters.push(`afade=t=in:st=0:d=0.02,afade=t=out:st=${fadeOutStart.toFixed(3)}:d=0.04`)
    }
    return ['-y', '-i', options.sourcePath, '-vn', '-af', filters.join(','), ...codec, options.targetPath]
  }

  const start = Math.max(0, options.start)
  const end = Math.max(start + 0.05, options.end)
  const duration = end - start
  const fadeOutStart = Math.max(0, duration - 0.05)
  const applyFade = options.applyFade !== false
  const filterArgs = applyFade
    ? ['-af', `afade=t=in:st=0:d=0.02,afade=t=out:st=${fadeOutStart.toFixed(3)}:d=0.04`]
    : []

  return [
    '-y',
    '-ss',
    start.toFixed(3),
    '-to',
    end.toFixed(3),
    '-i',
    options.sourcePath,
    ...filterArgs,
    ...codec,
    options.targetPath,
  ]
}

export function exportExtension(format: AudioExportFormat): string {
  return format
}
