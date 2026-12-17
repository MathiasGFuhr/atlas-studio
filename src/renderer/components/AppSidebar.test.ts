import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { MUSIC_FLOW_PATH, MUSIC_FLOW_STUDIO_PATH } from '@shared/workspaceCapabilities'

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
      'Atlas Flow',
      'Prompts Flow',
      'Prompts',
      'Capas',
      'Canais',
    ])
  })

  it('expõe o estúdio de geração e o extrator como rotas distintas e navegáveis', () => {
    const items = SIDEBAR_NAV_SECTIONS.flatMap((section) => section.items)
    expect(items.find((item) => item.to === MUSIC_FLOW_STUDIO_PATH)).toMatchObject({ label: 'Atlas Flow', end: true })
    expect(items.find((item) => item.to === MUSIC_FLOW_PATH)).toMatchObject({ label: 'Prompts Flow', end: true })
    // Regressão: o estúdio existia, mas não estava ligado ao roteador.
    const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8')
    expect(app).toContain('<Route path={MUSIC_FLOW_STUDIO_PATH} element={<FlowWorkspacePage />} />')
    expect(app).toContain('<Route path={MUSIC_FLOW_PATH} element={<FlowPromptsPage />} />')
    expect(app).toContain("flowWorkspace: () => import('./pages/FlowWorkspacePage')")
  })

  it('Clipe com IA aparece com proteção por chave e é o único item restrito', () => {
    const items = SIDEBAR_NAV_SECTIONS.flatMap((section) => section.items)
    expect(items.filter((item) => item.locked).map((item) => item.label)).toEqual(['Clipe com IA'])
  })
})
