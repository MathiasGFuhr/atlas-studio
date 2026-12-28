import { describe, expect, it, vi } from 'vitest'
import type { EditorProject } from '../../../shared/editor/types'

vi.mock('../../repositories/channelRepository', () => ({
  channelRepository: { get: (id: string) => (id === 'canal-1' ? { id, name: 'Lia Ramos' } : null) },
}))

import { buildMusicContextForEditorProject } from './EditorAiDirectorService'

const project = (extra: Partial<EditorProject>) => ({ id: 'p', name: 'Noite', ...extra }) as EditorProject

describe('contexto musical do diretor', () => {
  it('usa o nome do canal do projeto como artista', () => {
    expect(buildMusicContextForEditorProject(project({ channelId: 'canal-1' })).artistName).toBe('Lia Ramos')
  })

  it('sem canal, não há artista', () => {
    expect(buildMusicContextForEditorProject(project({ channelId: null })).artistName).toBeNull()
  })
})
