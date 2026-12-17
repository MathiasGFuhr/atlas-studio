import { describe, expect, it } from 'vitest'
import { homeCalendarDays } from './homeCalendar'

describe('homeCalendarDays', () => {
  it('mostra as semanas completas de dezembro e inclui janeiro do ano seguinte', () => {
    const days = homeCalendarDays(2026, 11)
    expect(days).toHaveLength(35)
    expect(days[0]).toEqual({ key: '2026-11-29', day: 29, inMonth: false })
    expect(days.at(-1)).toEqual({ key: '2027-01-02', day: 2, inMonth: false })
    expect(days.filter((d) => d.inMonth)).toHaveLength(31)
  })

  it('navega em janeiro sem datas inválidas do mês 00', () => {
    const days = homeCalendarDays(2027, 0)
    expect(days[0].key).toBe('2026-12-27')
    expect(days.filter((d) => d.inMonth)).toHaveLength(31)
    expect(new Set(days.map((d) => d.key)).size).toBe(days.length)
  })

  it('representa corretamente fevereiro bissexto', () => {
    const days = homeCalendarDays(2028, 1)
    expect(days.filter((d) => d.inMonth)).toHaveLength(29)
    expect(days.find((d) => d.key === '2028-02-29')?.inMonth).toBe(true)
    expect(days.length % 7).toBe(0)
  })
})
