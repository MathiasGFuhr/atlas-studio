import { useEffect, useState } from 'react'
import { todayDateKey } from '@shared/channelVideos'

/** Data local de hoje. O Atlas fica dias aberto, então a data precisa virar sozinha. */
export function useTodayKey(): string {
  const [today, setToday] = useState(() => todayDateKey())
  useEffect(() => {
    const check = () => setToday(todayDateKey())
    const timer = setInterval(check, 30_000)
    document.addEventListener('visibilitychange', check)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', check)
    }
  }, [])
  return today
}
