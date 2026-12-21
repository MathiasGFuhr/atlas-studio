import type { ChannelVideo } from '@shared/types'
import { parseDateKey } from '@shared/channelVideos'

export interface CalendarDropDecision {
  shouldMove: boolean
  videoId: string
  fromDate: string
  toDate: string
}

/**
 * Decide se soltar um vídeo em `targetDateKey` deve disparar reagendamento.
 * Rejeita datas inválidas, vídeos já publicados ou soltar no mesmo dia de origem.
 */
export function resolveCalendarDropDecision(
  video: Pick<ChannelVideo, 'id' | 'scheduledDate' | 'status'> | null | undefined,
  targetDateKey: string | null | undefined,
): CalendarDropDecision {
  if (!video || !targetDateKey || !parseDateKey(targetDateKey)) {
    return {
      shouldMove: false,
      videoId: video?.id ?? '',
      fromDate: video?.scheduledDate ?? '',
      toDate: targetDateKey ?? '',
    }
  }
  if (video.status === 'publicado' || video.scheduledDate === targetDateKey) {
    return {
      shouldMove: false,
      videoId: video.id,
      fromDate: video.scheduledDate,
      toDate: targetDateKey,
    }
  }
  return {
    shouldMove: true,
    videoId: video.id,
    fromDate: video.scheduledDate,
    toDate: targetDateKey,
  }
}

/**
 * Aplica a movimentação otimista na lista de vídeos visíveis no calendário.
 * Se o vídeo veio de outro mês (arraste atravessando meses), insere-o na nova data.
 */
export function applyOptimisticVideoMove(
  videos: ChannelVideo[],
  movedVideo: ChannelVideo,
  targetDateKey: string,
): ChannelVideo[] {
  const updated: ChannelVideo = { ...movedVideo, scheduledDate: targetDateKey }
  let found = false
  const next = videos.map((item) => {
    if (item.id !== movedVideo.id) return item
    found = true
    return updated
  })
  if (!found) next.push(updated)
  return next.sort(
    (a, b) =>
      a.scheduledDate.localeCompare(b.scheduledDate) || a.createdAt.localeCompare(b.createdAt),
  )
}
