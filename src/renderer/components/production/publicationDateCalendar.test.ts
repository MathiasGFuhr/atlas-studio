import { describe, expect, it } from 'vitest'
import type { ChannelVideo } from '@shared/types'
import {
  classifyVideoMarker,
  computeCalendarFetchRange,
  computeCalendarPopoverPosition,
  countMonthScheduledVideos,
  filterScheduledPublicationVideos,
  findNextFreeDateKey,
  formatBrazilianDate,
  formatCalendarMonthTitle,
  formatFullDayHeading,
  formatShortWeekdayDate,
  groupVideosByDate,
  listOtherVideosOnDate,
  listUpcomingInMonth,
} from './publicationDateCalendar'

function makeVideo(overrides: Partial<ChannelVideo> = {}): ChannelVideo {
  return {
    id: overrides.id ?? 'vid-1',
    channelId: overrides.channelId ?? 'daniel',
    title: overrides.title ?? 'O Céu Não Atrasou',
    description: '',
    thumbnailPath: '',
    scheduledDate: overrides.scheduledDate ?? '2026-12-21',
    status: overrides.status ?? 'agendando',
    publicationKind: overrides.publicationKind ?? 'video',
    scriptId: null,
    projectId: overrides.projectId ?? null,
    projectFolderPath: null,
    titleScore: null,
    createdAt: overrides.createdAt ?? '2026-12-18T10:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-12-18T10:00:00.000Z',
    ...overrides,
  }
}

describe('publicationDateCalendar', () => {
  const fixedNow = new Date(2026, 11, 21, 10, 0, 0) // 21/12/2026 (segunda)

  it('formata mês, data brasileira e rótulos de dia corretamente', () => {
    expect(formatCalendarMonthTitle(2026, 11)).toBe('Dezembro 2026')
    expect(formatBrazilianDate('2026-12-24')).toBe('24/12/2026')
    expect(formatBrazilianDate('')).toBe('')
    expect(formatShortWeekdayDate('2026-12-21', fixedNow)).toBe('Hoje · 21 dez')
    expect(formatShortWeekdayDate('2026-12-22', fixedNow)).toBe('Amanhã · 22 dez')
    expect(formatShortWeekdayDate('2026-12-24', fixedNow)).toBe('qui, 24 dez')
    expect(formatFullDayHeading('2026-12-21', fixedNow)).toBe('Hoje · Seg, 21 de dezembro')
  })

  it('calcula intervalo cobrindo grade inteira e janela futura de 60 dias', () => {
    const range = computeCalendarFetchRange(2026, 11, fixedNow)
    expect(range.gridFrom).toBe('2026-11-29')
    expect(range.gridTo).toBe('2027-01-02')
    expect(range.from).toBe('2026-11-29')
    expect(range.to).toBe('2027-02-19')
  })

  it('classifica marcadores e ignora o próprio projeto ao detectar conflitos e próximo dia livre', () => {
    const videos: ChannelVideo[] = [
      makeVideo({ id: 'v-self', projectId: 'proj-1', scheduledDate: '2026-12-21', status: 'editando' }),
      makeVideo({ id: 'v-other', projectId: 'proj-2', scheduledDate: '2026-12-22', status: 'agendando' }),
      makeVideo({ id: 'v-short', scheduledDate: '2026-12-23', publicationKind: 'short', status: 'editando' }),
      makeVideo({ id: 'v-pub', scheduledDate: '2026-12-15', status: 'publicado' }),
    ]

    expect(classifyVideoMarker(videos[0], 'v-self', 'proj-1')).toBe('current')
    expect(classifyVideoMarker(videos[1], 'v-self', 'proj-1')).toBe('video')
    expect(classifyVideoMarker(videos[2], 'v-self', 'proj-1')).toBe('short')
    expect(classifyVideoMarker(videos[3], 'v-self', 'proj-1')).toBe('published')

    // Vídeos já publicados são ocultados do calendário de publicação (somente agendados)
    expect(filterScheduledPublicationVideos(videos).map((v) => v.id)).toEqual([
      'v-self',
      'v-other',
      'v-short',
    ])

    const byDate = groupVideosByDate(videos)
    expect(byDate.has('2026-12-15')).toBe(false)
    expect(listOtherVideosOnDate(byDate, '2026-12-21', 'v-self', 'proj-1')).toHaveLength(0)
    expect(listOtherVideosOnDate(byDate, '2026-12-22', 'v-self', 'proj-1')).toHaveLength(1)

    // Dia 21 é o próprio projeto (livre de outros), então com startFrom 22 pula 22 e 23 e sugere 24
    // Um vídeo já publicado no dia 24 não bloqueia a data livre
    expect(
      findNextFreeDateKey(
        [...videos, makeVideo({ id: 'v-pub-24', scheduledDate: '2026-12-24', status: 'publicado' })],
        {
          now: fixedNow,
          startFromDateKey: '2026-12-22',
          currentVideoId: 'v-self',
          currentProjectId: 'proj-1',
        },
      ),
    ).toBe('2026-12-24')

    expect(countMonthScheduledVideos(videos, 2026, 11)).toEqual({
      total: 3,
      pending: 3,
      published: 0,
    })

    expect(listUpcomingInMonth(videos, 2026, 11, 2).map((v) => v.scheduledDate)).toEqual([
      '2026-12-21',
      '2026-12-22',
    ])
  })

  it('posiciona o popover abaixo, acima ou contido na viewport sem sair dos limites', () => {
    // Espaço suficiente abaixo do botão: abre logo abaixo (rect.bottom + gap)
    expect(
      computeCalendarPopoverPosition({
        triggerRect: { top: 120, bottom: 162, left: 48, width: 320 },
        viewportWidth: 1280,
        viewportHeight: 820,
        popoverHeight: 500,
      }),
    ).toEqual({ top: 168, left: 48, width: 404, maxHeight: 796 })

    // Sem espaço abaixo mas com espaço acima: abre logo acima do botão
    expect(
      computeCalendarPopoverPosition({
        triggerRect: { top: 620, bottom: 662, left: 48, width: 320 },
        viewportWidth: 1280,
        viewportHeight: 760,
        popoverHeight: 500,
      }),
    ).toEqual({ top: 114, left: 48, width: 404, maxHeight: 736 })

    // Janela justa (caso da tela de publicação): mantém inteiro visível respeitando a margem
    const tight = computeCalendarPopoverPosition({
      triggerRect: { top: 210, bottom: 252, left: 1050, width: 320 },
      viewportWidth: 1280,
      viewportHeight: 700,
      popoverHeight: 520,
    })
    expect(tight).toEqual({ top: 168, left: 864, width: 404, maxHeight: 676 })
    expect(tight.top + 520).toBeLessThanOrEqual(700 - 12)
    expect(tight.left + tight.width).toBeLessThanOrEqual(1280 - 12)

    // Viewport muito baixa: limita maxHeight à altura útil e ancora na margem superior
    const short = computeCalendarPopoverPosition({
      triggerRect: { top: 180, bottom: 222, left: 20, width: 260 },
      viewportWidth: 360,
      viewportHeight: 420,
      popoverHeight: 520,
    })
    expect(short).toEqual({ top: 12, left: 12, width: 336, maxHeight: 396 })
  })
})
