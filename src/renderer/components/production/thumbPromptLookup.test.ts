import { describe, expect, it } from 'vitest'
import type { CustomPrompt, CustomPromptTab, SharedPrompt } from '@shared/quickPrompts'
import { findThumbnailLibraryPrompt } from './thumbPromptLookup'

function makePrompt(overrides: Partial<CustomPrompt> & Pick<CustomPrompt, 'id' | 'name' | 'text'>): CustomPrompt {
  return {
    category: 'custom',
    tabId: null,
    projectId: null,
    isPublic: false,
    createdAt: '2026-11-18T12:00:00.000Z',
    updatedAt: '2026-11-18T12:00:00.000Z',
    ...overrides,
  }
}

describe('findThumbnailLibraryPrompt', () => {
  it('encontra o prompt da aba "prompt Thumb" e prioriza a versão local editada', () => {
    const tabs: CustomPromptTab[] = [
      { id: 'tab-lipsync', name: 'LipSync', sortOrder: 0, createdAt: '2026-11-10T00:00:00Z', updatedAt: '2026-11-10T00:00:00Z' },
      { id: 'tab-thumb', name: 'prompt Thumb', sortOrder: 1, createdAt: '2026-11-18T00:00:00Z', updatedAt: '2026-11-18T00:00:00Z' },
    ]
    const prompts: CustomPrompt[] = [
      makePrompt({ id: 'p-1', name: 'Cantor no palco', tabId: 'tab-lipsync', text: 'Close-up singing on stage.' }),
      makePrompt({
        id: 'p-thumb',
        name: 'DIREÇÃO MASTER — THUMBNAILS MUSICAIS COM CONCEITO E IDENTIDADE',
        tabId: 'tab-thumb',
        isPublic: true,
        text: '# DIREÇÃO MASTER — THUMBNAILS MUSICAIS COM CONCEITO E IDENTIDADE\nVERSÃO 4.0',
      }),
    ]
    const shared: SharedPrompt[] = [
      {
        id: 'sh-1',
        localPromptId: 'p-thumb',
        name: 'DIREÇÃO MASTER — THUMBNAILS MUSICAIS COM CONCEITO E IDENTIDADE',
        text: 'Versão antiga pública',
        tabName: 'prompt Thumb',
        authorId: 'u-1',
        authorName: 'Mathias',
        publishedAt: '2026-11-18T12:00:00Z',
        updatedAt: '2026-11-18T12:00:00Z',
      },
    ]

    const resolved = findThumbnailLibraryPrompt(prompts, tabs, shared)
    expect(resolved).toMatchObject({
      id: 'p-thumb',
      source: 'local',
      tabName: 'prompt Thumb',
    })
    expect(resolved?.text).toContain('VERSÃO 4.0')
  })

  it('usa o catálogo público compartilhado como fallback quando ainda não existe cópia local', () => {
    const shared: SharedPrompt[] = [
      {
        id: 'sh-thumb',
        localPromptId: 'remote-1',
        name: 'DIREÇÃO MASTER — THUMBNAILS MUSICAIS',
        text: '# DIREÇÃO MASTER — THUMBNAILS MUSICAIS\nConteúdo completo',
        tabName: 'prompt Thumb',
        authorId: 'u-1',
        authorName: 'Mathias',
        publishedAt: '2026-11-18T12:00:00Z',
        updatedAt: '2026-11-18T12:00:00Z',
      },
    ]

    const resolved = findThumbnailLibraryPrompt([], [], shared)
    expect(resolved).toMatchObject({
      id: 'sh-thumb',
      source: 'shared',
      tabName: 'prompt Thumb',
      text: '# DIREÇÃO MASTER — THUMBNAILS MUSICAIS\nConteúdo completo',
    })
  })

  it('continua encontrando o prompt mesmo se o usuário renomear ou trocar de aba', () => {
    const tabs: CustomPromptTab[] = [
      { id: 'tab-thumb', name: 'prompt Thumb', sortOrder: 0, createdAt: '2026-11-18T00:00:00Z', updatedAt: '2026-11-18T00:00:00Z' },
    ]
    const renamedInTab = findThumbnailLibraryPrompt(
      [makePrompt({ id: 'p-v5', name: 'Meu modelo v5', tabId: 'tab-thumb', text: 'Novo texto de thumb v5' })],
      tabs,
    )
    expect(renamedInTab?.id).toBe('p-v5')

    const movedOutOfTab = findThumbnailLibraryPrompt(
      [makePrompt({ id: 'p-moved', name: 'DIREÇÃO MASTER — THUMBNAILS', tabId: null, text: 'Prompt completo' })],
      [],
    )
    expect(movedOutOfTab?.id).toBe('p-moved')
  })

  it('retorna null quando não há nenhum prompt de thumb na biblioteca (nunca copia prompt alheio)', () => {
    const prompts: CustomPrompt[] = [
      makePrompt({ id: 'p-lip', name: 'Close de cantor', text: 'Medium close-up singing live.' }),
      makePrompt({ id: 'p-empty', name: 'Thumb vazia', text: '   ' }),
    ]
    expect(findThumbnailLibraryPrompt(prompts, [], [])).toBeNull()
  })
})
