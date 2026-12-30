import { describe, expect, it } from 'vitest'
import type { AtlasTask } from './types'
import {
  deriveReleaseNotifications,
  deriveTaskNotifications,
  deriveUpdateNotification,
  mergeReadKeys,
  normalizeNotificationReadKeys,
  notificationDueHint,
  sortNotifications,
  taskNotificationId,
  unreadNotifications,
  type ReleaseNotificationRecord,
} from './notifications'

function task(partial: Partial<AtlasTask> & Pick<AtlasTask, 'id' | 'title'>): AtlasTask {
  return {
    description: '',
    status: 'pending',
    priority: 'normal',
    category: 'general',
    dueDate: null,
    relatedType: null,
    relatedId: null,
    createdAt: '2026-09-15T10:00:00.000Z',
    updatedAt: '2026-09-15T10:00:00.000Z',
    completedAt: null,
    ...partial,
  }
}

const today = '2026-09-15'

describe('notificações de tarefas', () => {
  it('gera chave estável e não duplica a mesma tarefa/prazo', () => {
    const items = [
      task({ id: 'a', title: 'Atrasada', dueDate: '2026-09-14' }),
      task({ id: 'a', title: 'Atrasada', dueDate: '2026-09-14' }),
    ]
    const derived = deriveTaskNotifications(items, today)
    expect(derived).toHaveLength(1)
    expect(derived[0].id).toBe(taskNotificationId('overdue', 'a', '2026-09-14'))
  })

  it('ignora concluídas, sem prazo e prazos futuros', () => {
    const items = [
      task({ id: 'done', title: 'Feita', dueDate: '2026-09-14', status: 'completed' }),
      task({ id: 'none', title: 'Sem prazo' }),
      task({ id: 'later', title: 'Depois', dueDate: '2026-09-20' }),
    ]
    expect(deriveTaskNotifications(items, today)).toEqual([])
  })

  it('ordena atrasadas antes de hoje e usa texto relativo', () => {
    const items = [
      task({
        id: 'today',
        title: 'Finalizar música Johann Falk',
        dueDate: '2026-09-15',
        createdAt: '2026-09-14T08:00:00.000Z',
      }),
      task({
        id: 'old',
        title: 'Mais antiga',
        dueDate: '2026-09-10',
        createdAt: '2026-09-01T08:00:00.000Z',
      }),
      task({
        id: 'late',
        title: 'Criar Canal Cantor Alemão',
        dueDate: '2026-09-14',
        createdAt: '2026-09-13T08:00:00.000Z',
      }),
    ]
    const derived = deriveTaskNotifications(items, today)
    expect(derived.map((item) => item.id)).toEqual([
      taskNotificationId('overdue', 'late', '2026-09-14'),
      taskNotificationId('overdue', 'old', '2026-09-10'),
      taskNotificationId('today', 'today', '2026-09-15'),
    ])
    expect(derived[0]).toMatchObject({
      title: 'Tarefa atrasada',
      body: 'Criar Canal Cantor Alemão',
      hint: 'Venceu ontem',
      href: '/tarefas?task=late',
    })
    expect(derived[2]).toMatchObject({
      title: 'Para hoje',
      body: 'Finalizar música Johann Falk',
      hint: 'Hoje',
    })
    expect(notificationDueHint('2026-09-10', today)).toBe('Venceu há 5 dias')
  })

  it('não reaparece como pendente depois de concluída', () => {
    const pending = task({ id: 'x', title: 'X', dueDate: '2026-09-14' })
    const done = { ...pending, status: 'completed' as const, completedAt: '2026-09-15T12:00:00.000Z' }
    expect(deriveTaskNotifications([pending], today)).toHaveLength(1)
    expect(deriveTaskNotifications([done], today)).toHaveLength(0)
  })

  it('normaliza chaves lidas e calcula não lidas', () => {
    const items = deriveTaskNotifications(
      [task({ id: 'a', title: 'A', dueDate: '2026-09-14' })],
      today,
    )
    const keys = normalizeNotificationReadKeys(['', items[0].id, items[0].id, 1] as unknown[])
    expect(keys).toEqual([items[0].id])
    expect(unreadNotifications(items, keys)).toHaveLength(0)
    expect(mergeReadKeys([], [items[0].id, items[0].id])).toEqual([items[0].id])
  })
})

describe('notificações do pacote de lançamento', () => {
  const now = new Date(2026, 11, 30, 13, 0, 0)
  const sameDay = new Date(2026, 11, 30, 12, 48, 0).toISOString()
  const otherDay = new Date(2026, 11, 29, 9, 15, 0).toISOString()

  it('formata títulos, descrição, tradução, thumbs e capas com horário e link direto para Publicação', () => {
    const records: ReleaseNotificationRecord[] = [
      { id: 'r1', projectId: 'p1', projectName: 'Poeira e Graça', itemKind: 'titles', createdAt: sameDay },
      { id: 'r2', projectId: 'p1', projectName: 'Poeira e Graça', itemKind: 'description', createdAt: sameDay },
      { id: 'r3', projectId: 'p1', projectName: 'Poeira e Graça', itemKind: 'translation', createdAt: sameDay },
      { id: 'r4', projectId: 'p2', projectName: 'O Velho Ficou Prá Trás', itemKind: 'thumbnail', readyCount: 3, totalCount: 3, createdAt: sameDay },
      { id: 'r5', projectId: 'p3', projectName: 'Meu Filho Voltou', itemKind: 'cover', readyCount: 2, totalCount: 3, createdAt: otherDay },
      { id: 'r6', projectId: 'p4', projectName: 'Não Foi Por Merecer', itemKind: 'thumbnail', readyCount: 1, totalCount: 1, createdAt: sameDay },
    ]
    const items = deriveReleaseNotifications(records, now)
    expect(items).toHaveLength(6)
    expect(items.find((i) => i.id === 'r1')).toMatchObject({
      kind: 'release-ready',
      title: 'Títulos e descrição prontos',
      body: 'Poeira e Graça',
      hint: 'Pronto às 12:48',
      href: '/musica/projetos/p1?aba=publication',
      actionLabel: 'Abrir projeto',
    })
    expect(items.find((i) => i.id === 'r2')?.title).toBe('Descrição pronta')
    expect(items.find((i) => i.id === 'r3')?.title).toBe('Tradução dos títulos pronta')
    expect(items.find((i) => i.id === 'r4')).toMatchObject({
      title: 'Thumbs prontas',
      body: 'O Velho Ficou Prá Trás',
      hint: '3 prontas · 12:48',
      href: '/musica/projetos/p2?aba=publication',
    })
    expect(items.find((i) => i.id === 'r5')).toMatchObject({
      title: 'Capas prontas',
      body: 'Meu Filho Voltou',
      hint: '2 de 3 prontas · 29/12 às 09:15',
    })
    expect(items.find((i) => i.id === 'r6')).toMatchObject({
      title: 'Thumb pronta',
      hint: 'Pronta às 12:48',
    })
  })

  it('prioriza atualização, depois entregas do pacote de lançamento mais recentes, depois tarefas', () => {
    const update = deriveUpdateNotification({ state: 'available', availableVersion: '2.0.186' })!
    const release = deriveReleaseNotifications([
      { id: 'rel-old', projectId: 'p1', projectName: 'Antiga', itemKind: 'cover', createdAt: otherDay },
      { id: 'rel-new', projectId: 'p2', projectName: 'Nova', itemKind: 'titles', createdAt: sameDay },
    ], now)
    const tasks = deriveTaskNotifications([task({ id: 't1', title: 'Tarefa', dueDate: '2026-09-14' })], today)
    const ordered = sortNotifications([...tasks, ...release, update])
    expect(ordered.map((i) => i.id)).toEqual([update.id, 'rel-new', 'rel-old', tasks[0].id])
  })
})
