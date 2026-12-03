import React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { AiDirectorLibraryPanel } from './AiDirectorLibraryPanel'
import type { EditorTimeline } from '@shared/editor/types'

vi.mock('../../lib/api', () => ({
  getAtlasApi: () => ({
    claude: {
      status: vi.fn(async () => null),
      onAuthStateChanged: () => () => {},
    },
    codex: {
      status: vi.fn(async () => null),
      onAuthStateChanged: () => () => {},
    },
    antigravity: {
      status: vi.fn(async () => null),
      onAuthStateChanged: () => () => {},
    },
    settings: {
      get: vi.fn(async () => null),
      update: vi.fn(async () => null),
    },
    agents: {
      getCapabilities: vi.fn(async () => null),
    },
    editor: {
      runAiDirector: vi.fn(),
    },
  }),
}))

const sampleTimeline: EditorTimeline = {
  aspect: '16:9',
  fps: 30,
  tracks: [{ id: 't1', kind: 'video', name: 'Vídeo 1', muted: false, locked: false, hidden: false }],
  clips: [],
  watermarks: [],
}

describe('AiDirectorLibraryPanel — renderização UI Editar com IA', () => {
  it('renderiza seletor dos 4 provedores (Claude, Codex, Antigravity, Local), presets e botão de troca de imagens', () => {
    const html = renderToStaticMarkup(
      React.createElement(AiDirectorLibraryPanel, {
        projectId: 'ed-1',
        timeline: sampleTimeline,
        upgradeableImagesCount: 3,
        busy: false,
        canUndo: false,
        selectedProvider: 'claude',
        onProviderChange: () => {},
        onUpgradeFramesNow: () => {},
        onApplyTimeline: () => {},
        onUndo: () => {},
        onOpenSettings: () => {},
        onToast: () => {},
      }),
    )

    expect(html).toContain('Editar com IA')
    expect(html).toContain('3 pronto(s)')
    expect(html).toContain('Trocar 3 imagem(ns) por vídeo agora')
    expect(html).toContain('data-testid="editor-ai-provider-claude"')
    expect(html).toContain('data-testid="editor-ai-provider-codex"')
    expect(html).toContain('data-testid="editor-ai-provider-antigravity"')
    expect(html).toContain('data-testid="editor-ai-provider-manual"')
    expect(html).toContain('Direção completa')
    expect(html).toContain('Ritmo cinematográfico')
    expect(html).toContain('Clipe dinâmico')
    expect(html).toContain('Corte seco limpo')
    expect(html).toContain('data-testid="editor-run-ai-director"')
    expect(html).toContain('Editar com Claude')
  })

  it('mostra status Sincronizado quando não há imagens pendentes e modo local sem aviso de offline', () => {
    const html = renderToStaticMarkup(
      React.createElement(AiDirectorLibraryPanel, {
        projectId: 'ed-1',
        timeline: sampleTimeline,
        upgradeableImagesCount: 0,
        busy: false,
        canUndo: true,
        selectedProvider: 'manual',
        onProviderChange: () => {},
        onUpgradeFramesNow: () => {},
        onApplyTimeline: () => {},
        onUndo: () => {},
        onOpenSettings: () => {},
        onToast: () => {},
      }),
    )

    expect(html).toContain('Sincronizado')
    expect(html).toContain('Aplicar edição local')
    expect(html).not.toContain('editor-ai-provider-offline-warning')
  })
})
