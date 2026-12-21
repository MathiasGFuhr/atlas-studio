import { describe, expect, it } from 'vitest'
import type { ChannelVideo } from '@shared/types'
import { applyOptimisticVideoMove, resolveCalendarDropDecision } from './channelCalendarDrag'

function makeVideo(overrides: Partial<ChannelVideo> = {}): ChannelVideo {
  return {
    id: overrides.id ?? 'vid-1',
    channelId: overrides.channelId ?? 'daniel',
    title: overrides.title ?? 'A Ansiedade Cai Por Terra',
    description: '',
    thumbnailPath: '',
    scheduledDate: overrides.scheduledDate ?? '2026-12-23',
    status: overrides.status ?? 'agendando',
    publicationKind: overrides.publicationKind ?? 'video',
    scriptId: null,
    projectId: null,
    projectFolderPath: null,
    titleScore: null,
    createdAt: overrides.createdAt ?? '2026-12-18T10:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-12-18T10:00:00.000Z',
    ...overrides,
  }
}

describe('channelCalendarDrag', () => {
  it('permite mover vídeo agendado para outro dia válido e ignora mesmo dia ou publicado', () => {
    const scheduled = makeVideo({ id: 'v1', scheduledDate: '2026-12-23', status: 'agendando' })
    expect(resolveCalendarDropDecision(scheduled, '2026-12-24')).toEqual({
      shouldMove: true,
      videoId: 'v1',
      fromDate: '2026-12-23',
      toDate: '2026-12-24',
    })
    expect(resolveCalendarDropDecision(scheduled, '2026-12-23').shouldMove).toBe(false)
    expect(resolveCalendarDropDecision(scheduled, 'invalido').shouldMove).toBe(false)

    const published = makeVideo({ id: 'v2', scheduledDate: '2026-12-15', status: 'publicado' })
    expect(resolveCalendarDropDecision(published, '2026-12-24').shouldMove).toBe(false)
  })

  it('atualiza otimisticamente e reordena por data, inclusive quando atravessa mês', () => {
    const v1 = makeVideo({ id: 'v1', scheduledDate: '2026-12-15' })
    const v2 = makeVideo({ id: 'v2', scheduledDate: '2026-12-23' })
    const movedSameMonth = applyOptimisticVideoMove([v1, v2], v2, '2026-12-24')
    expect(movedSameMonth.map((v) => `${v.id}:${v.scheduledDate}`)).toEqual([
      'v1:2026-12-15',
      'v2:2026-12-24',
    ])

    // Vídeo arrastado de dezembro para uma grade já virada para janeiro (ainda não está em `videos`)
    const janVideo = makeVideo({ id: 'v3', scheduledDate: '2027-01-10' })
    const movedCrossMonth = applyOptimisticVideoMove([janVideo], v2, '2027-01-05')
    expect(movedCrossMonth.map((v) => `${v.id}:${v.scheduledDate}`)).toEqual([
      'v2:2027-01-05',
      'v3:2027-01-10',
    ])
  })
})
