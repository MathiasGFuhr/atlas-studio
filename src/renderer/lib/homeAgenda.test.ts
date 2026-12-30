import { describe, expect, it } from 'vitest'
import type { ChannelVideo } from '@shared/types'
import {
  agendaRangeLabel,
  agendaWindow,
  dayHeadline,
  groupAgendaByDay,
  longDayLabel,
  shiftDateKey,
  shortVideoTitle,
  splitDay,
  visibleDayVideos,
} from './homeAgenda'

function video(id: string, scheduledDate: string, status: ChannelVideo['status'] = 'agendando'): ChannelVideo {
  return { id, scheduledDate, status, title: id, channelId: 'c', createdAt: id } as ChannelVideo
}

describe('agendaWindow', () => {
  it('começa no domingo da semana atual e atravessa o ano', () => {
    const days = agendaWindow('2026-12-30')
    expect(days).toHaveLength(28)
    expect(days[0]).toEqual({ key: '2026-12-27', label: '27 dez' })
    expect(days[3]).toEqual({ key: '2026-12-30', label: '30' })
    expect(days[5]).toEqual({ key: '2027-01-01', label: '1 jan' })
    expect(days.at(-1)?.key).toBe('2027-01-23')
  })

  it('anda quatro semanas por página, sem repetir nem pular dias', () => {
    expect(agendaWindow('2026-12-30', 1)[0].key).toBe('2027-01-24')
    expect(agendaWindow('2026-12-30', -1).at(-1)?.key).toBe('2026-12-26')
  })

  it('no domingo, a própria data abre a janela', () => {
    expect(agendaWindow('2027-01-03')[0].key).toBe('2027-01-03')
  })

  it('descreve o período em português', () => {
    expect(agendaRangeLabel(agendaWindow('2026-12-30'))).toBe('27 de dezembro a 23 de janeiro')
    expect(longDayLabel('2026-12-30', true)).toBe('quarta, 30 de dezembro')
    expect(longDayLabel('2027-01-02', true)).toBe('sábado, 2 de janeiro')
  })
})

describe('shiftDateKey', () => {
  it('vira mês, ano e fevereiro bissexto', () => {
    expect(shiftDateKey('2026-12-31', 1)).toBe('2027-01-01')
    expect(shiftDateKey('2028-02-28', 1)).toBe('2028-02-29')
    expect(shiftDateKey('2027-01-01', -1)).toBe('2026-12-31')
  })
})

describe('groupAgendaByDay', () => {
  it('põe o que falta publicar antes do que já saiu e mantém a ordem', () => {
    const map = groupAgendaByDay([
      video('a', '2026-12-30', 'publicado'),
      video('b', '2026-12-30'),
      video('c', '2026-12-31'),
      video('d', '2026-12-30', 'editando'),
    ])
    expect(map.get('2026-12-30')?.map((v) => v.id)).toEqual(['b', 'd', 'a'])
    expect(map.get('2026-12-31')?.map((v) => v.id)).toEqual(['c'])
    expect(map.get('2027-01-01')).toBeUndefined()
  })
})

describe('visibleDayVideos', () => {
  const list = (n: number) => Array.from({ length: n }, (_, i) => video(String(i), '2026-12-30'))
  it('mostra até quatro inteiros; acima disso, três e o restante', () => {
    expect(visibleDayVideos(list(4), false)).toMatchObject({ hidden: 0, shown: { length: 4 } })
    expect(visibleDayVideos(list(5), false)).toMatchObject({ hidden: 2, shown: { length: 3 } })
    expect(visibleDayVideos(list(5), true)).toMatchObject({ hidden: 0, shown: { length: 5 } })
  })
})

describe('dayHeadline', () => {
  it('resume o dia', () => {
    const day = (...videos: ChannelVideo[]) => splitDay(videos)
    expect(dayHeadline(day(video('a', 'x')), 'today')).toBe('Falta 1 para publicar')
    expect(dayHeadline(day(video('a', 'x'), video('b', 'x')), 'today')).toBe('Faltam 2 para publicar')
    expect(dayHeadline(day(video('a', 'x'), video('b', 'x')), 'tomorrow')).toBe('2 para publicar')
    expect(dayHeadline(day(video('a', 'x', 'publicado')), 'today')).toBe('Tudo publicado')
    expect(dayHeadline(day(), 'today')).toBe('Dia livre')
  })
})

describe('shortVideoTitle', () => {
  it('tira o que repete o artista ou explica o vídeo', () => {
    expect(shortVideoTitle('Who Comes to Mind? — Say It While They’re Here | STONEHOUND', 'STONEHOUND')).toBe('Who Comes to Mind? — Say It While They’re Here')
    expect(shortVideoTitle('I Missed My Exit on Purpose — Maggie Holloway', 'Maggie Holloway')).toBe('I Missed My Exit on Purpose')
    expect(shortVideoTitle('Yrsa Hald | Shut Up and Row!', 'Yrsa Hald')).toBe('Shut Up and Row!')
  })

  it('não apaga o nome no meio da frase nem devolve vazio', () => {
    expect(shortVideoTitle('Yrsa Hald Sings for the Sea | Official', 'Yrsa Hald')).toBe('Yrsa Hald Sings for the Sea')
    expect(shortVideoTitle('Yrsa Hald', 'Yrsa Hald')).toBe('Yrsa Hald')
    expect(shortVideoTitle('  ', 'Yrsa Hald')).toBe('Sem título')
    expect(shortVideoTitle('Paz | Rio', null)).toBe('Paz')
  })
})
