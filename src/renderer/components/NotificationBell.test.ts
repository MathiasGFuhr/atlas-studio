import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { formatReleaseNotification } from '@shared/notifications'

vi.mock('../lib/api', () => ({ getAtlasApi: () => ({}) }))
import { NotificationItemRow } from './NotificationBell'

describe('NotificationItemRow', () => {
  it('renderiza entrega pronta do Pacote de lançamento com horário, cor success e botão Abrir projeto', () => {
    const now = new Date(2026, 11, 30, 13, 0, 0)
    const createdAt = new Date(2026, 11, 30, 12, 48, 0).toISOString()
    const item = formatReleaseNotification(
      {
        id: 'release-ready:p1:thumbnail:g1:abc',
        projectId: 'p1',
        projectName: 'Poeira e Graça',
        itemKind: 'thumbnail',
        readyCount: 3,
        totalCount: 3,
        createdAt,
      },
      now,
    )

    const html = renderToStaticMarkup(
      createElement(NotificationItemRow, {
        item,
        isUnread: true,
        active: false,
        onHover: () => {},
        onOpen: () => {},
        onMarkRead: () => {},
      }),
    )

    expect(html).toContain('Thumbs prontas')
    expect(html).toContain('Poeira e Graça')
    expect(html).toContain('3 prontas · 12:48')
    expect(html).toContain('text-success')
    expect(html).toContain('aria-label="Abrir projeto: Poeira e Graça"')
    expect(html).toContain('Abrir projeto')
    expect(html).toContain('Lida')
  })
})
