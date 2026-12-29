import type { ChannelVideo, ChannelVideoStatus } from '@shared/types'
import { parseDateKey, toDateKey, todayDateKey } from '@shared/channelVideos'
import { homeCalendarDays, type HomeCalendarDay } from '../../lib/homeCalendar'

export const CALENDAR_WEEKDAYS_PT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'] as const

const MONTHS_FULL_PT = [
  'Janeiro',
  'Fevereiro',
  'Março',
  'Abril',
  'Maio',
  'Junho',
  'Julho',
  'Agosto',
  'Setembro',
  'Outubro',
  'Novembro',
  'Dezembro',
] as const

const MONTHS_SHORT_PT = [
  'jan',
  'fev',
  'mar',
  'abr',
  'mai',
  'jun',
  'jul',
  'ago',
  'set',
  'out',
  'nov',
  'dez',
] as const

const WEEKDAYS_SHORT_PT = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'] as const

export type PublicationMarkerKind = 'current' | 'published' | 'short' | 'video'

export interface PublicationCalendarRange {
  from: string
  to: string
  gridFrom: string
  gridTo: string
}

export function formatCalendarMonthTitle(year: number, month: number): string {
  const safeMonth = ((month % 12) + 12) % 12
  return `${MONTHS_FULL_PT[safeMonth]} ${year}`
}

export function formatBrazilianDate(dateKey: string): string {
  const date = parseDateKey(dateKey)
  if (!date) return ''
  const dd = String(date.getDate()).padStart(2, '0')
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  return `${dd}/${mm}/${date.getFullYear()}`
}

export function formatShortWeekdayDate(dateKey: string, now = new Date()): string {
  const date = parseDateKey(dateKey)
  if (!date) return dateKey
  const today = todayDateKey(now)
  const tomorrow = todayDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
  if (dateKey === today) return `Hoje · ${date.getDate()} ${MONTHS_SHORT_PT[date.getMonth()]}`
  if (dateKey === tomorrow) return `Amanhã · ${date.getDate()} ${MONTHS_SHORT_PT[date.getMonth()]}`
  return `${WEEKDAYS_SHORT_PT[date.getDay()]}, ${date.getDate()} ${MONTHS_SHORT_PT[date.getMonth()]}`
}

export function formatFullDayHeading(dateKey: string, now = new Date()): string {
  const date = parseDateKey(dateKey)
  if (!date) return dateKey
  const today = todayDateKey(now)
  const tomorrow = todayDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1))
  const wd = WEEKDAYS_SHORT_PT[date.getDay()]
  const wdCap = wd.charAt(0).toUpperCase() + wd.slice(1)
  const base = `${wdCap}, ${date.getDate()} de ${MONTHS_FULL_PT[date.getMonth()].toLowerCase()}`
  if (dateKey === today) return `Hoje · ${base}`
  if (dateKey === tomorrow) return `Amanhã · ${base}`
  return base
}

/**
 * Intervalo de consulta para o calendário do cantor: cobre toda a grade visível
 * (incluindo dias de virada de mês) e uma janela de 60 dias a partir de hoje
 * para o cálculo confiável de "Próximo livre" e resumo rápido.
 */
export function computeCalendarFetchRange(
  year: number,
  month: number,
  now = new Date(),
): PublicationCalendarRange {
  const cells = homeCalendarDays(year, month)
  const gridFrom = cells[0]?.key ?? toDateKey(year, month, 1)
  const gridTo = cells[cells.length - 1]?.key ?? toDateKey(year, month, new Date(year, month + 1, 0).getDate())
  const todayKey = todayDateKey(now)
  const horizonDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 60)
  const horizonKey = todayDateKey(horizonDate)
  const from = gridFrom < todayKey ? gridFrom : todayKey
  const to = gridTo > horizonKey ? gridTo : horizonKey
  return { from, to, gridFrom, gridTo }
}

export function isSameProductionVideo(
  video: ChannelVideo,
  currentVideoId?: string | null,
  currentProjectId?: string | null,
): boolean {
  if (currentVideoId && video.id === currentVideoId) return true
  if (
    currentProjectId &&
    video.projectId === currentProjectId &&
    video.publicationKind !== 'short'
  ) {
    return true
  }
  return false
}

export function classifyVideoMarker(
  video: ChannelVideo,
  currentVideoId?: string | null,
  currentProjectId?: string | null,
): PublicationMarkerKind {
  if (isSameProductionVideo(video, currentVideoId, currentProjectId)) return 'current'
  if (video.status === 'publicado') return 'published'
  if (video.publicationKind === 'short') return 'short'
  return 'video'
}

export function filterScheduledPublicationVideos(videos: ChannelVideo[]): ChannelVideo[] {
  return videos.filter((video) => video.status !== 'publicado')
}

export function groupVideosByDate(videos: ChannelVideo[]): Map<string, ChannelVideo[]> {
  const map = new Map<string, ChannelVideo[]>()
  for (const video of videos) {
    if (video.status === 'publicado') continue
    const key = video.scheduledDate?.trim()
    if (!key) continue
    const list = map.get(key)
    if (list) list.push(video)
    else map.set(key, [video])
  }
  return map
}

export function countMonthScheduledVideos(
  videos: ChannelVideo[],
  year: number,
  month: number,
): { total: number; pending: number; published: number } {
  const prefix = `${year}-${String(month + 1).padStart(2, '0')}-`
  let total = 0
  let pending = 0
  for (const video of videos) {
    if (video.status === 'publicado') continue
    if (!video.scheduledDate.startsWith(prefix)) continue
    total += 1
    pending += 1
  }
  return { total, pending, published: 0 }
}

/**
 * Encontra o próximo dia livre (sem nenhum outro vídeo/Short agendado do cantor) a partir de hoje,
 * ignorando vídeos já publicados e o próprio vídeo atualmente em edição.
 */
export function findNextFreeDateKey(
  videos: ChannelVideo[],
  options: {
    now?: Date
    startFromDateKey?: string
    currentVideoId?: string | null
    currentProjectId?: string | null
    maxDays?: number
  } = {},
): string {
  const now = options.now ?? new Date()
  const maxDays = options.maxDays ?? 60
  const startDate =
    (options.startFromDateKey ? parseDateKey(options.startFromDateKey) : null) ??
    new Date(now.getFullYear(), now.getMonth(), now.getDate())

  const occupied = new Set<string>()
  for (const video of videos) {
    if (video.status === 'publicado') continue
    if (isSameProductionVideo(video, options.currentVideoId, options.currentProjectId)) continue
    occupied.add(video.scheduledDate)
  }

  for (let offset = 0; offset <= maxDays; offset += 1) {
    const candidate = new Date(
      startDate.getFullYear(),
      startDate.getMonth(),
      startDate.getDate() + offset,
    )
    const key = todayDateKey(candidate)
    if (!occupied.has(key)) return key
  }
  return todayDateKey(startDate)
}

export function listUpcomingInMonth(
  videos: ChannelVideo[],
  year: number,
  month: number,
  limit = 4,
): ChannelVideo[] {
  const prefix = `${year}-${String(month + 1).padStart(2, '0')}-`
  return videos
    .filter((v) => v.status !== 'publicado' && v.scheduledDate.startsWith(prefix))
    .sort((a, b) => a.scheduledDate.localeCompare(b.scheduledDate) || a.createdAt.localeCompare(b.createdAt))
    .slice(0, limit)
}

export function listOtherVideosOnDate(
  videosByDate: Map<string, ChannelVideo[]>,
  dateKey: string,
  currentVideoId?: string | null,
  currentProjectId?: string | null,
): ChannelVideo[] {
  if (!dateKey) return []
  const items = videosByDate.get(dateKey) ?? []
  return items.filter((v) => !isSameProductionVideo(v, currentVideoId, currentProjectId))
}

export function videoStatusShortLabel(status: ChannelVideoStatus): string {
  switch (status) {
    case 'publicado':
      return 'Publicado'
    case 'agendando':
      return 'Agendando'
    case 'editando':
      return 'Editando'
    case 'colocando':
      return 'Colocando'
    default:
      return status
  }
}

export function buildCalendarCells(year: number, month: number): HomeCalendarDay[] {
  return homeCalendarDays(year, month)
}

export interface CalendarPopoverPosition {
  top: number
  left: number
  width: number
  maxHeight: number
}

export interface ComputeCalendarPopoverPositionInput {
  triggerRect: { top: number; bottom: number; left: number; width: number }
  viewportWidth: number
  viewportHeight: number
  popoverHeight: number
  preferredWidth?: number
  margin?: number
  gap?: number
}

/**
 * Calcula a posição fixa do popover do calendário dentro da viewport.
 * Evita reposicionar em hover mantendo a altura da prévia fixa no componente.
 */
export function computeCalendarPopoverPosition({
  triggerRect,
  viewportWidth,
  viewportHeight,
  popoverHeight,
  preferredWidth = 404,
  margin = 12,
  gap = 6,
}: ComputeCalendarPopoverPositionInput): CalendarPopoverPosition {
  const safeViewportW = Math.max(300, viewportWidth)
  const safeViewportH = Math.max(264, viewportHeight)
  const width = Math.round(Math.min(preferredWidth, Math.max(280, safeViewportW - margin * 2)))
  const left = Math.round(Math.max(margin, Math.min(triggerRect.left, safeViewportW - width - margin)))
  const maxHeight = Math.max(240, Math.floor(safeViewportH - margin * 2))
  const effectiveHeight = Math.min(Math.max(1, popoverHeight), maxHeight)

  const spaceBelow = safeViewportH - triggerRect.bottom - margin - gap
  const spaceAbove = triggerRect.top - margin - gap
  const maxTop = Math.max(margin, safeViewportH - effectiveHeight - margin)

  let rawTop: number
  if (spaceBelow >= effectiveHeight) {
    rawTop = triggerRect.bottom + gap
  } else if (spaceAbove >= effectiveHeight) {
    rawTop = triggerRect.top - effectiveHeight - gap
  } else if (spaceBelow >= spaceAbove) {
    rawTop = Math.min(triggerRect.bottom + gap, maxTop)
  } else {
    rawTop = Math.min(triggerRect.top - effectiveHeight - gap, maxTop)
  }

  const top = Math.round(Math.max(margin, Math.min(rawTop, maxTop)))
  return { top, left, width, maxHeight }
}
