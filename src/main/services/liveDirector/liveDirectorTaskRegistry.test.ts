import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LiveDirectorBackgroundTask } from '../../../shared/liveDirector/contracts'
import {
  listLiveDirectorActiveTasks,
  resetLiveDirectorTaskRegistryForTests,
  runLiveDirectorTrackedTask,
  subscribeLiveDirectorTaskEvents,
} from './liveDirectorTaskRegistry'

describe('liveDirectorTaskRegistry', () => {
  afterEach(() => {
    resetLiveDirectorTaskRegistryForTests()
  })

  it('rastreia tarefas por show, coalesce cliques duplicados no mesmo tipo e emite running -> completed', async () => {
    const events: LiveDirectorBackgroundTask[] = []
    const unsubscribe = subscribeLiveDirectorTaskEvents((ev) => events.push(ev))

    let resolveRun!: (value: string) => void
    const runSpy = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveRun = resolve
        }),
    )

    const p1 = runLiveDirectorTrackedTask({
      projectId: 'show-a',
      kind: 'concepts',
      busyKey: 'concepts',
      label: 'Propondo 3 conceitos de show…',
      run: runSpy,
      summarize: (res) => `Pronto: ${res}`,
    })
    // Clique duplicado no mesmo show e mesma operação reutiliza a promise em voo
    const p2 = runLiveDirectorTrackedTask({
      projectId: 'show-a',
      kind: 'concepts',
      busyKey: 'concepts',
      label: 'Propondo 3 conceitos de show…',
      run: vi.fn(async () => 'duplicado'),
    })

    // Show B roda livremente em paralelo sem conflito com Show A
    const pShowB = runLiveDirectorTrackedTask({
      projectId: 'show-b',
      kind: 'concepts',
      busyKey: 'concepts',
      label: 'Propondo 3 conceitos de show…',
      run: async () => 'conceitos-b',
    })

    expect(runSpy).toHaveBeenCalledTimes(1)
    expect(listLiveDirectorActiveTasks('show-a')).toHaveLength(1)
    expect(listLiveDirectorActiveTasks('show-a')[0]).toMatchObject({
      projectId: 'show-a',
      kind: 'concepts',
      busyKey: 'concepts',
      status: 'running',
    })

    expect(await pShowB).toBe('conceitos-b')
    expect(listLiveDirectorActiveTasks('show-b')).toEqual([])
    expect(listLiveDirectorActiveTasks('show-a')).toHaveLength(1)

    resolveRun('3 conceitos')
    expect(await p1).toBe('3 conceitos')
    expect(await p2).toBe('3 conceitos')
    expect(listLiveDirectorActiveTasks()).toEqual([])

    const showAEvents = events.filter((e) => e.projectId === 'show-a')
    expect(showAEvents.map((e) => e.status)).toEqual(['running', 'completed'])
    expect(showAEvents[1]?.message).toBe('Pronto: 3 conceitos')
    unsubscribe()
  })

  it('limpa o estado ativo e emite evento failed quando a tarefa falha', async () => {
    const events: LiveDirectorBackgroundTask[] = []
    subscribeLiveDirectorTaskEvents((ev) => events.push(ev))

    await expect(
      runLiveDirectorTrackedTask({
        projectId: 'show-err',
        kind: 'direction',
        busyKey: 'direction',
        label: 'Gerando direção…',
        run: async () => {
          throw new Error('Provedor desconectado')
        },
      }),
    ).rejects.toThrow('Provedor desconectado')

    expect(listLiveDirectorActiveTasks('show-err')).toEqual([])
    expect(events.map((e) => e.status)).toEqual(['running', 'failed'])
    expect(events[1]?.error).toBe('Provedor desconectado')
  })
})
