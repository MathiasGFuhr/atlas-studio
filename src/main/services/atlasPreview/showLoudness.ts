import { runFfmpegResult } from '../audio/ffmpeg'

/** Volume percebido e pico real da faixa, pela norma usada nas plataformas de vídeo. */
export async function measureLoudness(file: string): Promise<{ lufs: number; truePeak: number }> {
  const { stderr } = await runFfmpegResult(['-hide_banner', '-nostats', '-i', file, '-vn', '-af', 'ebur128=peak=true', '-f', 'null', '-'])
  const summary = stderr.slice(stderr.lastIndexOf('Summary:'))
  const lufs = Number(/I:\s*(-?[\d.]+)\s*LUFS/.exec(summary)?.[1]), truePeak = Number(/Peak:\s*(-?[\d.]+)\s*dBFS/.exec(summary)?.[1])
  if (!Number.isFinite(lufs) || !Number.isFinite(truePeak)) throw new Error('Não foi possível medir o volume da música.')
  return { lufs, truePeak }
}
