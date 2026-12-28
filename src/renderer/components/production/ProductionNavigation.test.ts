import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { describe, expect, it, vi } from 'vitest'
import { ProductionNavigation } from './ProductionNavigation'

const station = vi.hoisted(() => ({ canMakeClip: true }))

vi.mock('../../hooks/useActiveProject', () => ({
  useOptionalActiveProject: () => ({ activeProjectId: 'a', projects: [{ id: 'a', name: 'Estrada', channelId: 'c1' }] }),
}))
vi.mock('../../hooks/useOwnerStationAccess', () => ({
  useOptionalOwnerStationAccess: () => ({ allowed: station.canMakeClip, ready: true }),
}))
vi.mock('../../lib/api', () => ({ getAtlasApi: () => ({}) }))
vi.mock('../Toast', () => ({ useToast: () => ({ pushError: () => {} }) }))

function barButtons(): string[] {
  const html = renderToStaticMarkup(
    createElement(MemoryRouter, { initialEntries: ['/musica/projetos/a?aba=publication'] }, createElement(ProductionNavigation)),
  )
  return [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map(match => match[1]!.replace(/<[^>]+>/g, ''))
}

describe('barra do projeto', () => {
  it('mostra somente Clipe, Editor, Publicação e Calendário para qualquer estação', () => {
    station.canMakeClip = true
    expect(barButtons()).toEqual(['Clipe', 'Editor', 'Publicação', 'Calendário'])
    station.canMakeClip = false
    expect(barButtons()).toEqual(['Clipe', 'Editor', 'Publicação', 'Calendário'])
  })
})
