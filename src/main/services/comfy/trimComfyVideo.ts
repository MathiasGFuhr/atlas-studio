import { comfyOutputTrimSeconds } from '../../../shared/comfy'
import { probeAudioDuration } from '../audio/audioProbe'
import { cropVideo1920x1088To1080p, probeVideo, trimVideoToDuration } from '../media/ffmpegVideo'

/**
 * Depois do download do Comfy: o vídeo veio com folga; corta no tempo real do áudio da cena.
 * Se não houver o que cortar, ou se o FFmpeg falhar, o arquivo baixado permanece.
 */
export async function trimComfyVideoToAudio(videoPath: string, audioPath: string): Promise<boolean> {
  const audioDuration = await probeAudioDuration(audioPath)
  let videoDuration: number | null = null
  try {
    const probe = await probeVideo(videoPath)
    videoDuration = probe.duration > 0 ? probe.duration : null
  } catch {
    videoDuration = null
  }
  const trimTo = comfyOutputTrimSeconds(videoDuration, audioDuration)
  if (trimTo == null) return false
  await trimVideoToDuration(videoPath, trimTo)
  return true
}

/**
 * Recorte vertical centralizado opcional para saídas HQ-B (`1920×1088` -> `1920×1080`),
 * removendo 4 px no topo e 4 px na base sem reescalar e preservando o áudio via `-c:a copy`.
 */
export async function cropComfyVideoTo1080p(videoPath: string): Promise<boolean> {
  return cropVideo1920x1088To1080p(videoPath)
}
