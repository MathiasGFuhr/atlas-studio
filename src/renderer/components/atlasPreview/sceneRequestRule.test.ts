import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import type { PreviewProject } from '../../../shared/atlasPreview/contracts'
import { SceneRequest } from './SceneInspector'
import type { PreviewAiChatSession } from './usePreviewAiChat'

// O ambiente de teste não resolve o alias da API simulada; aqui nada é salvo.
vi.mock('../../lib/api', () => ({ getAtlasApi: () => ({}) }))

const project = { sourceProjectId: 'p1', sourceChannelId: 'c1', channelName: 'Cantor' } as PreviewProject

const render = (input: string) => {
  const chat = { input, messages: [], loading: false, effectiveProvider: 'claude' } as unknown as PreviewAiChatSession
  return renderToStaticMarkup(createElement(SceneRequest, { chat, project, disabled: false, label: 'O que mudar no clipe?', onOpenChat: () => undefined }))
}

describe('SceneRequest', () => {
  it('oferece guardar como regra o que foi escrito, sem precisar abrir a conversa', () => {
    expect(render('cantor sempre no palco')).toContain('Lembrar disso')
  })

  it('não oferece regra com a caixa vazia', () => {
    expect(render('  ')).not.toContain('Lembrar disso')
  })
})
