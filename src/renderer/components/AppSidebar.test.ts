import { describe, expect, it, vi } from 'vitest'

vi.mock('../lib/api', () => ({
  getAtlasApi: () => ({}),
}))

import { SIDEBAR_NAV_SECTIONS } from './AppSidebar'

describe('AppSidebar navigation', () => {
  it('não exibe as abas removidas (Shorts, Ideias, Chat, Tarefas e Financeiro) e preserva o núcleo de produção', () => {
    const items = SIDEBAR_NAV_SECTIONS.flatMap((section) => section.items)
    const routes = items.map((item) => item.to)
    const labels = items.map((item) => item.label)

    for (const removedRoute of ['/shorts', '/ideias', '/equipe', '/tarefas', '/financeiro']) {
      expect(routes).not.toContain(removedRoute)
    }
    for (const removedLabel of ['Shorts', 'Ideias', 'Chat', 'Tarefas', 'Financeiro']) {
      expect(labels).not.toContain(removedLabel)
    }

    expect(labels).toEqual([
      'Início',
      'Clipe com IA',
      'Editor',
      'Cortes',
      'Lipsync',
      'Flow',
      'Prompts',
      'Capas',
      'Canais',
    ])
  })

  it('Clipe com IA aparece com proteção por chave e é o único item restrito', () => {
    const items = SIDEBAR_NAV_SECTIONS.flatMap((section) => section.items)
    expect(items.filter((item) => item.locked).map((item) => item.label)).toEqual(['Clipe com IA'])
  })
})
