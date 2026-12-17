import { todayDateKey } from '@shared/channelVideos'

export interface HomeCalendarDay {
  key: string
  day: number
  inMonth: boolean
}

export function homeCalendarDays(year: number, month: number): HomeCalendarDay[] {
  const first = new Date(year, month, 1)
  const daysInMonth = new Date(year, month + 1, 0).getDate()
  const startWeekday = first.getDay()
  const count = Math.ceil((startWeekday + daysInMonth) / 7) * 7

  return Array.from({ length: count }, (_, index) => {
    const date = new Date(year, month, 1 - startWeekday + index)
    return {
      key: todayDateKey(date),
      day: date.getDate(),
      inMonth: date.getMonth() === month && date.getFullYear() === year,
    }
  })
}
