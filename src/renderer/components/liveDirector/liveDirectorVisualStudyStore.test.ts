import { afterEach, describe, expect, it, vi } from 'vitest'
import type { getAtlasApi } from '../../lib/api'
import {
  getVisualStudyState,
  resetVisualStudyStoreForTests,
  runVisualStudyInBackground,
  updateVisualStudyState,
} from './liveDirectorVisualStudyStore'

describe('liveDirectorVisualStudyStore', () => {
  afterEach(() => {
    resetVisualStudyStoreForTests()
  })

  it('mantém o Estudo Visual rodando e preserva os cartões extraídos mesmo fora do ciclo de vida do drawer', async () => {
    let resolveChat!: (value: unknown) => void
    const sendChat = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveChat = resolve
        }),
    )
    const fakeApi = {
      neural: {
        getChat: vi.fn().mockResolvedValue({
          providers: [{ id: 'codex', ready: true, label: 'Codex' }],
        }),
        sendChat,
      },
    } as unknown as ReturnType<typeof getAtlasApi>

    updateVisualStudyState('show-1', (prev) => ({
      ...prev,
      open: true,
      note: 'Foco em plateia em contra-plano',
      images: [{ path: 'D:/ex1.jpg', name: 'ex1.jpg', dataUrl: null }],
    }))

    const runPromise = runVisualStudyInBackground({
      projectId: 'show-1',
      accountId: 'acc-1',
      api: fakeApi,
    })

    // Chamada concorrente enquanto já está rodando é ignorada (sem duplicar Visão IA)
    await runVisualStudyInBackground({
      projectId: 'show-1',
      accountId: 'acc-1',
      api: fakeApi,
    })
    expect(getVisualStudyState('show-1').running).toBe(true)
    expect(sendChat).toHaveBeenCalledTimes(1)

    resolveChat({
      chat: {
        messages: [
          {
            role: 'assistant',
            text: 'Extraídas 2 ideias cinematográficas.',
            proposals: [
              { id: 'prop-1', title: 'Close 135mm na plateia', category: 'Plateia', text: 'Contra-plano do palco.' },
              { id: 'prop-2', title: 'Baterista no refrão', category: 'Banda', text: 'Over-the-shoulder nos pratos.' },
            ],
          },
        ],
      },
    })
    await runPromise

    const done = getVisualStudyState('show-1')
    expect(done.running).toBe(false)
    expect(done.summary).toBe('Extraídas 2 ideias cinematográficas.')
    expect(done.proposals).toHaveLength(2)
    expect(done.images).toEqual([])
  })
})
