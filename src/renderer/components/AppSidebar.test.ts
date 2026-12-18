import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { MUSIC_AI_STUDIO_PATH, MUSIC_FLOW_PATH, MUSIC_FLOW_STUDIO_PATH, MUSIC_TRACKS_PATH } from '@shared/workspaceCapabilities'

vi.mock('../lib/api', () => ({
  getAtlasApi: () => ({}),
}))

import { SIDEBAR_NAV_SECTIONS } from './AppSidebar'

describe('AppSidebar navigation', () => {
  it('não exibe as abas removidas (Clipe com IA, Shorts, Ideias, Chat, Tarefas e Financeiro) e preserva o núcleo de produção', () => {
    const items = SIDEBAR_NAV_SECTIONS.flatMap((section) => section.items)
    const routes = items.map((item) => item.to)
    const labels = items.map((item) => item.label)

    for (const removedRoute of [MUSIC_AI_STUDIO_PATH, '/shorts', '/ideias', '/equipe', '/tarefas', '/financeiro']) {
      expect(routes).not.toContain(removedRoute)
    }
    for (const removedLabel of ['Clipe com IA', 'Shorts', 'Ideias', 'Chat', 'Tarefas', 'Financeiro']) {
      expect(labels).not.toContain(removedLabel)
    }

    expect(labels).toEqual([
      'Início',
      'Editor',
      'Cortes',
      'Lipsync',
      'Atlas Flow',
      'Biblioteca de Prompts',
      'Capas',
      'Canais',
    ])
  })

  it('integra a preparação no Atlas Flow e conserva o atalho antigo', () => {
    const items = SIDEBAR_NAV_SECTIONS.flatMap((section) => section.items)
    expect(items.find((item) => item.to === MUSIC_FLOW_STUDIO_PATH)).toMatchObject({ label: 'Atlas Flow', end: true })
    expect(items.find((item) => item.to === MUSIC_FLOW_PATH)).toBeUndefined()
    // Regressão: o estúdio existia, mas não estava ligado ao roteador.
    const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8')
    expect(app).toContain('<Route path={MUSIC_FLOW_STUDIO_PATH} element={<FlowWorkspacePage />} />')
    expect(app).toContain('<Route path={MUSIC_FLOW_PATH} element={<FlowPromptsPage />} />')
    const legacy = readFileSync(new URL('../pages/FlowPromptsPage.tsx', import.meta.url), 'utf8')
    expect(legacy).toContain("aba: 'preparation'")
    expect(app).toContain("flowWorkspace: () => import('./pages/FlowWorkspacePage')")
  })

  it('oculta Clipe com IA do menu sem excluir a rota protegida nem os projetos antigos', () => {
    const items = SIDEBAR_NAV_SECTIONS.flatMap((section) => section.items)
    expect(items.find((item) => item.to === MUSIC_AI_STUDIO_PATH)).toBeUndefined()
    const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8')
    expect(app).toContain('<Route path={MUSIC_AI_STUDIO_PATH} element={<AiClipRouteGate />} />')
  })

  it('abre a lista de cantores pelo menu Cortes, mesmo com um projeto ativo', () => {
    const items = SIDEBAR_NAV_SECTIONS.flatMap((section) => section.items)
    expect(items.find((item) => item.label === 'Cortes')?.to).toBe(MUSIC_TRACKS_PATH)
    expect(MUSIC_TRACKS_PATH).toBe('/musica/faixas')

    const sidebar = readFileSync(new URL('./AppSidebar.tsx', import.meta.url), 'utf8')
    expect(sidebar).not.toContain('navigateToActiveTrack')
    expect(sidebar).toContain('navigate(to)')
    // O Editor ainda pode abrir diretamente o projeto ativo.
    expect(sidebar).toContain('activeProject.navigateToActiveEditor()')

    const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8')
    expect(app).toContain('<Route path="/musica/faixas" element={<MusicPage />} />')
    expect(app).toContain('<Route path="/musica/faixas/:id" element={<MusicEditorPage />} />')
    const page = readFileSync(new URL('../pages/MusicPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain("const groupId = searchParams.get('cantor')")
    expect(page).toContain('onClick={() => setGroupId(group.id)}')
  })
})
