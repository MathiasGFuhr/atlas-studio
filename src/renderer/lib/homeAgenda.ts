import type { ChannelVideo } from '@shared/types'
import { isPublishedChannelVideo, parseDateKey, todayDateKey } from '@shared/channelVideos'

export const AGENDA_WINDOW_DAYS = 28
const DAY_LIMIT = 4

export type AgendaDay = { key: string; label: string }
export type DaySplit = { pending: ChannelVideo[]; published: ChannelVideo[] }

export function shiftDateKey(key: string, days: number): string {
  const date = parseDateKey(key)
  return date ? todayDateKey(new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)) : key
}

/** Quatro semanas inteiras a partir do domingo da semana de hoje. `page` anda de quatro em quatro. */
export function agendaWindow(today: string, page = 0): AgendaDay[] {
  const weekday = parseDateKey(today)?.getDay() ?? 0
  const start = shiftDateKey(today, page * AGENDA_WINDOW_DAYS - weekday)
  return Array.from({ length: AGENDA_WINDOW_DAYS }, (_, index) => {
    const key = shiftDateKey(start, index)
    const day = Number(key.slice(8))
    const month = index === 0 || day === 1
      ? ` ${parseDateKey(key)?.toLocaleDateString('pt-BR', { month: 'short' }).replace('.', '')}`
      : ''
    return { key, label: `${day}${month}` }
  })
}

export function longDayLabel(key: string, weekday = false): string {
  return parseDateKey(key)?.toLocaleDateString('pt-BR', {
    day: 'numeric',
    month: 'long',
    ...(weekday ? { weekday: 'long' as const } : {}),
  }).replace('-feira', '') ?? key
}

export function agendaRangeLabel(days: AgendaDay[]): string {
  return `${longDayLabel(days[0].key)} a ${longDayLabel(days[days.length - 1].key)}`
}

export function splitDay(videos: ChannelVideo[]): DaySplit {
  return {
    pending: videos.filter((video) => !isPublishedChannelVideo(video)),
    published: videos.filter(isPublishedChannelVideo),
  }
}

/** Em cada dia, o que falta publicar vem antes do que já saiu. */
export function groupAgendaByDay(videos: ChannelVideo[]): Map<string, ChannelVideo[]> {
  const { pending, published } = splitDay(videos)
  const map = new Map<string, ChannelVideo[]>()
  for (const video of [...pending, ...published]) {
    const list = map.get(video.scheduledDate)
    if (list) list.push(video)
    else map.set(video.scheduledDate, [video])
  }
  return map
}

export function visibleDayVideos(videos: ChannelVideo[], expanded: boolean): { shown: ChannelVideo[]; hidden: number } {
  if (expanded || videos.length <= DAY_LIMIT) return { shown: videos, hidden: 0 }
  const shown = videos.slice(0, DAY_LIMIT - 1)
  return { shown, hidden: videos.length - shown.length }
}

export function dayHeadline({ pending, published }: DaySplit, day: 'today' | 'tomorrow'): string {
  const count = pending.length
  if (!count) return published.length ? 'Tudo publicado' : 'Dia livre'
  if (day === 'tomorrow') return `${count} para publicar`
  return `${count === 1 ? 'Falta' : 'Faltam'} ${count} para publicar`
}

/** Título sem o nome do artista, que já aparece ao lado, e sem os complementos depois da barra. */
export function shortVideoTitle(title: string, channelName: string | null | undefined): string {
  const name = channelName?.trim().toLowerCase() ?? ''
  const parts = title.split('|').map((part) => part.trim()).filter(Boolean)
  const main = parts.find((part) => part.toLowerCase() !== name) ?? parts[0]
  if (!main) return 'Sem título'
  if (!name) return main
  const suffix = /^(.+?)\s+[—–-]\s+([^—–]+)$/.exec(main)
  return suffix && suffix[2].trim().toLowerCase() === name ? suffix[1] : main
}
