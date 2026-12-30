import React from 'react'
import { describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import type { EditorTimeline } from '@shared/editor/types'
import {
  DEFAULT_REMOTION_ASK_AI_PROMPT,
  REMOTION_QUICK_PROMPTS,
  RemotionLibraryPanel,
} from './RemotionLibraryPanel'

vi.mock('../../lib/api', () => ({
  getAtlasApi: () => ({
    creativeRuntime: {
      getSnapshot: vi.fn(async () => ({ resources: [] })),
      listRemotionCompositions: vi.fn(async () => []),
    },
  }),
}))

const sampleTimeline: EditorTimeline = {
  aspect: '16:9',
  fps: 24,
  tracks: [{ id: 't1', kind: 'video', name: 'Vídeo 1', muted: false, locked: false, hidden: false }],
  clips: [],
  watermarks: [],
}

describe('RemotionLibraryPanel — fluxo Pedir à IA e atalhos Remotion', () => {
  it('renderiza o botão Pedir à IA com data-testid e Novo TSX no painel Remotion', () => {
    const html = renderToStaticMarkup(
      React.createElement(RemotionLibraryPanel, {
        projectId: 'ed-remotion-1',
        timeline: sampleTimeline,
        assets: [],
        onInsertAsset: () => {},
        onRefreshProjectAssets: async () => [],
        onOpenAiDirector: () => {},
        onToast: () => {},
      }),
    )

    expect(html).toContain('data-testid="remotion-library-panel"')
    expect(html).toContain('data-testid="remotion-ask-ai-button"')
    expect(html).toContain('Pedir à IA')
    expect(html).toContain('Novo TSX')
  })

  it('oferece rascunho padrão e 3 pontos de partida focados em render_remotion_video', () => {
    expect(DEFAULT_REMOTION_ASK_AI_PROMPT).toContain('render_remotion_video')
    expect(REMOTION_QUICK_PROMPTS).toHaveLength(3)
    for (const starter of REMOTION_QUICK_PROMPTS) {
      expect(starter.title.trim().length).toBeGreaterThan(3)
      expect(starter.subtitle.trim().length).toBeGreaterThan(8)
      expect(starter.prompt).toContain('render_remotion_video')
    }
    expect(REMOTION_QUICK_PROMPTS.some((s) => s.prompt.includes('mediaBindings'))).toBe(true)
  })
})
