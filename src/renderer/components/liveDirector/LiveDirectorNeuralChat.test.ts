import { describe, expect, it, vi } from 'vitest'
import type { NeuralScopeTarget } from '@shared/neural/contracts'
import { pickLiveDirectorChatTarget } from './LiveDirectorNeuralChat'

vi.mock('../../lib/api', () => ({ getAtlasApi: vi.fn() }))

const targets: NeuralScopeTarget[] = [
  { scope: 'user', id: null, label: 'Minha memória', channelId: null },
  { scope: 'project', id: 'p1', label: 'Show 1', channelId: null },
]

describe('memória usada na conversa do Live Director', () => {
  it('usa o projeto só quando a conta pode acessá-lo', () => {
    expect(pickLiveDirectorChatTarget(targets, 'p1')).toMatchObject({ scope: 'project', id: 'p1' })
    expect(pickLiveDirectorChatTarget(targets, 'p2')).toMatchObject({ scope: 'user', id: null })
    expect(pickLiveDirectorChatTarget([], 'p1')).toMatchObject({ scope: 'user', id: null })
  })
})
