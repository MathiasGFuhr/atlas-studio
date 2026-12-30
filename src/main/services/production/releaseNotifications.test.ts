import { beforeEach, describe, expect, it, vi } from 'vitest'

const store = vi.hoisted(() => ({
  values: new Map<string, string>(),
  projects: new Set<string>(['p1', 'p2']),
}))

vi.mock('../../db/database', () => ({
  getDb: () => ({
    prepare: () => ({
      get: (k: string) => (store.values.has(k) ? { value: store.values.get(k) } : undefined),
      run: (k: string, v: string) => {
        store.values.set(k, v)
      },
    }),
    persist: () => {},
  }),
  requestDatabasePersistSoon: () => true,
}))

vi.mock('../../repositories/projectRepository', () => ({
  projectRepository: {
    get: (id: string) => (store.projects.has(id) ? { id, name: 'Projeto ' + id, workspace: 'music' } : null),
  },
}))

import {
  listReleaseNotifications,
  recordReleaseNotification,
  subscribeReleaseNotifications,
} from './releaseNotifications'

describe('releaseNotifications', () => {
  beforeEach(() => {
    store.values.clear()
    store.projects = new Set(['p1', 'p2'])
  })

  it('persiste, deduplica por id e dispara listeners na hora', () => {
    const received: string[] = []
    const unsub = subscribeReleaseNotifications((record) => {
      received.push(record.id)
    })

    const first = recordReleaseNotification({
      id: 'release-ready:p1:titles:1',
      projectId: 'p1',
      projectName: 'Poeira e Graça',
      itemKind: 'titles',
      createdAt: '2026-12-30T12:48:00.000Z',
    })
    const duplicate = recordReleaseNotification({
      id: 'release-ready:p1:titles:1',
      projectId: 'p1',
      projectName: 'Poeira e Graça',
      itemKind: 'titles',
      createdAt: '2026-12-30T12:49:00.000Z',
    })
    unsub()

    expect(first?.id).toBe('release-ready:p1:titles:1')
    expect(duplicate).toBeNull()
    expect(received).toEqual(['release-ready:p1:titles:1'])
    expect(listReleaseNotifications()).toHaveLength(1)
  })

  it('filtra projetos excluídos e limita o histórico aos últimos 30 itens', () => {
    const baseMs = Date.parse('2026-12-30T12:00:00.000Z')
    for (let i = 0; i < 35; i += 1) {
      recordReleaseNotification({
        id: `release-ready:p1:titles:${i}`,
        projectId: i === 34 ? 'p2' : 'p1',
        projectName: i === 34 ? 'Removido' : 'Ativo',
        itemKind: 'titles',
        createdAt: new Date(baseMs + i * 1000).toISOString(),
      })
    }
    expect(listReleaseNotifications()).toHaveLength(30)

    store.projects.delete('p2')
    const afterDelete = listReleaseNotifications()
    expect(afterDelete.some((item) => item.projectId === 'p2')).toBe(false)
    expect(afterDelete).toHaveLength(29)
  })
})
