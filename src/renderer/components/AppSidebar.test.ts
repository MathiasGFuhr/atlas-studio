import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import { MUSIC_AI_STUDIO_PATH, MUSIC_FLOW_PATH, MUSIC_FLOW_STUDIO_PATH } from '@shared/workspaceCapabilities'

vi.mock('../lib/api', () => ({
  getAtlasApi: () => ({}),
}))

import { SIDEBAR_NAV_SECTIONS } from './AppSidebar'

describe('AppSidebar navigation', () => {
  it('mantém a preferência de recolhimento manual, inclusive no Editor', () => {
    const sidebar=readFileSync(new URL('./AppSidebar.tsx',import.meta.url),'utf8')
    expect(sidebar).not.toContain('isEditorCanvasRoute')
    expect(sidebar).not.toContain('editorRestoreRef')
    expect(sidebar).not.toContain('compactViewport')
    expect(sidebar).toContain('localStorage.getItem(SIDEBAR_COLLAPSED_KEY)')
    expect(sidebar).toContain('localStorage.setItem(SIDEBAR_COLLAPSED_KEY')
  })

  it('mantém apenas Projetos como entrada global de produção e não redireciona pelo último projeto', () => {
    const items = SIDEBAR_NAV_SECTIONS.flatMap(section => section.items)
    expect(items.map(item=>item.label)).toEqual(['Início','Projetos','Canais'])
    expect(items.find(item=>item.label==='Projetos')).toMatchObject({to:'/musica',end:true})
    const sidebar=readFileSync(new URL('./AppSidebar.tsx',import.meta.url),'utf8')
    expect(sidebar).not.toContain('navigateToActiveTrack')
    expect(sidebar).not.toContain('navigateToActiveEditor')
    expect(sidebar).toContain('<ProductionNavigation collapsed={collapsed}')
    const bar=readFileSync(new URL('./ActiveProjectsBar.tsx',import.meta.url),'utf8')
    expect(bar).not.toContain('<ProductionNavigation')
    const projects=readFileSync(new URL('../pages/ProjectsPage.tsx',import.meta.url),'utf8')
    expect(projects).toContain("params.get('cantor')")
    expect(projects).not.toContain('Filtrar projetos por status ou tipo')
    expect(projects).toContain('<ProjectCatalogGroups groups={visibleArtists}')
  })

  it('integra a preparação no Atlas Flow e conserva o atalho antigo', () => {
    const items = SIDEBAR_NAV_SECTIONS.flatMap((section) => section.items)
    expect(items.find((item) => item.to === MUSIC_FLOW_STUDIO_PATH)).toBeUndefined()
    const contextual=readFileSync(new URL('./production/ProductionNavigation.tsx',import.meta.url),'utf8')
    expect(contextual).toContain('productionFlowPath(id,snapshot.flow.id)')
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
})
