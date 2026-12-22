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

  it('mantém Projetos e Editor como entradas globais de produção e não redireciona pelo último projeto', () => {
    const items = SIDEBAR_NAV_SECTIONS.flatMap(section => section.items)
    expect(items.map(item=>item.label)).toEqual(['Início','Projetos','Atlas Preview','Live Director','Seedance','Editor','Canais','Atlas Neural'])
    expect(items.find(item=>item.label==='Projetos')).toMatchObject({to:'/musica',end:true})
    expect(items.find(item=>item.label==='Editor')).toMatchObject({to:'/editor'})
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

  it('abre Atlas Neural como rota global independente e lazy, restrita à estação autorizada', () => {
    const items = SIDEBAR_NAV_SECTIONS.flatMap(section => section.items)
    expect(items.filter(item => item.to === '/neural')).toHaveLength(1)
    expect(items.find(item => item.to === '/neural')).toMatchObject({
      label: 'Atlas Neural',
      end: true,
      ownerOnly: true,
    })
    const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8')
    expect(app).toContain("neural: () => import('./pages/AtlasNeuralPage')")
    expect(app).toContain('<Route path="/neural" element={<OwnerStationRouteGate><AtlasNeuralPage /></OwnerStationRouteGate>} />')
    const page = readFileSync(new URL('../pages/AtlasNeuralPage.tsx', import.meta.url), 'utf8')
    expect(page).toContain('Memória desativada')
    expect(page).toContain('api.neural.getSnapshot()')
    expect(page).toContain('api.neural.setEnabled')
    expect(page).not.toMatch(/\bfetch\s*\(|localStorage|window\.atlas/)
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

  it('abre Live Director como aba global isolada e lazy restrita à estação autorizada', () => {
    const items = SIDEBAR_NAV_SECTIONS.flatMap(section => section.items)
    expect(items.filter(item => item.to === '/live-director')).toHaveLength(1)
    expect(items.find(item => item.to === '/live-director')).toMatchObject({
      label: 'Live Director',
      end: true,
      ownerOnly: true,
    })
    const sidebar = readFileSync(new URL('./AppSidebar.tsx', import.meta.url), 'utf8')
    expect(sidebar).toContain('useOptionalOwnerStationAccess')
    expect(sidebar).toContain('!item.ownerOnly || ownerStationAllowed')
    const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8')
    expect(app).toContain("liveDirector: () => import('./pages/LiveDirectorPage')")
    expect(app).toContain('<Route path="/live-director" element={<OwnerStationRouteGate><LiveDirectorPage /></OwnerStationRouteGate>} />')
  })

  it('mantém Atlas Preview lazy, isolado e exclusivo da estação autorizada', () => {
    const items = SIDEBAR_NAV_SECTIONS.flatMap(section => section.items)
    expect(items.filter(item => item.to === '/atlas-preview')).toHaveLength(1)
    expect(items.find(item => item.to === '/atlas-preview')).toMatchObject({
      label: 'Atlas Preview', ownerOnly: true, end: true,
    })
    const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8')
    expect(app).toContain("atlasPreview: () => import('./pages/AtlasPreviewPage')")
    expect(app).toContain('<Route path="/atlas-preview" element={<OwnerStationRouteGate><AtlasPreviewPage /></OwnerStationRouteGate>} />')
  })

  it('mantém a aba Seedance isolada e exclusiva da estação autorizada', () => {
    const items = SIDEBAR_NAV_SECTIONS.flatMap(section => section.items)
    expect(items.find(item => item.to === '/seedance')).toMatchObject({ label: 'Seedance', ownerOnly: true, end: true })
    const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8')
    expect(app).toContain('<Route path="/seedance" element={<OwnerStationRouteGate><SeedanceDirectorPage /></OwnerStationRouteGate>} />')
    expect(app).toContain("seedance: () => import('./pages/SeedanceDirectorPage')")
  })

  it('oculta Clipe com IA do menu sem excluir a rota protegida nem os projetos antigos', () => {
    const items = SIDEBAR_NAV_SECTIONS.flatMap((section) => section.items)
    expect(items.find((item) => item.to === MUSIC_AI_STUDIO_PATH)).toBeUndefined()
    const app = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8')
    expect(app).toContain('<Route path={MUSIC_AI_STUDIO_PATH} element={<AiClipRouteGate />} />')
  })
})
