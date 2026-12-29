import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { toSceneDraft, type PreviewProject, type PreviewScene } from '../../../shared/atlasPreview/contracts'
import { SceneInspector } from './SceneInspector'
import type { PreviewAiChatSession } from './usePreviewAiChat'

vi.mock('../../lib/api', () => ({ getAtlasApi: () => ({}) }))

const project = { sourceProjectId: 'p1', sourceChannelId: 'c1', channelName: 'Cantor' } as PreviewProject
const base = {
  id: 's', title: 'Estrada', track: 'broll', start: 0, end: 4, imagePrompt: 'Road.', videoPrompt: '', engine: 'flow', layoutId: 'l', cameraId: 'c',
  referenceIds: [], motion: [], locked: false, inputRevision: 1, chosenImageId: 'i', generation: null,
  images: [{ id: 'i', url: 'i.png', path: 'i.png', inputRevision: 1, createdAt: '2026-12-25T10:00:00Z' }],
} as unknown as PreviewScene

function render(over: Partial<PreviewScene>, chat: Partial<PreviewAiChatSession> = {}, blocked?: string) {
  const scene = { ...base, ...over }
  const none = () => undefined
  return renderToStaticMarkup(createElement(SceneInspector, {
    project, scene, draft: toSceneDraft(scene), busy: false, generateBusy: false, chatDisabled: false, blocked, reconcileBusy: false,
    chat: { input: '', messages: [], jobs: [], loading: false, error: '', effectiveProvider: 'claude', ...chat } as unknown as PreviewAiChatSession,
    onOpenChat: none, onChange: none, onSave: none, onDiscard: none, onCancel: none, onGenerate: none, onChoose: none, onUnlock: none, onReconcile: none, onRelease: none,
  }))
}
const job = { id: 'j', sceneId: 's', text: 'mais escuro', status: 'running' }

describe('painel da cena: pedir já cria a imagem', () => {
  it('avisa que a imagem é criada sozinha, antes e durante o pedido', () => {
    expect(render({})).toContain('a imagem nova é criada sozinha')
    expect(render({}, { jobs: [job] } as never)).toContain('A imagem nova começa sozinha')
  })

  it('segundo pedido durante a criação diz que espera a imagem atual', () => {
    const html = render({ generation: { id: 'g', flowSceneId: 'f', inputRevision: 1, status: 'running' } }, { jobs: [job] } as never)
    expect(html).toContain('Começa quando a imagem atual ficar pronta.')
    expect(html).not.toContain('A IA está escrevendo')
  })

  it('pedido recusado mostra o motivo no próprio painel', () => {
    const html = render({}, { messages: [
      { id: 'u', role: 'user', text: 'gere de novo', createdAt: '2026-12-25T11:00:00Z', scene: { id: 's' } },
      { id: 'a', role: 'assistant', text: 'O motivo está logo abaixo.', createdAt: '2026-12-25T11:01:00Z', actions: [{ kind: 'update_scene', status: 'skipped', summary: 'A alteração não foi aplicada.', error: 'Os vídeos estão em produção.' }] },
    ] } as never)
    expect(html).toContain('Os vídeos estão em produção.')
    expect(html).not.toContain('logo abaixo')
    expect(html).not.toContain('Diga de outro jeito')
  })

  it('com os vídeos em produção avisa antes de a pessoa escrever', () => {
    const html = render({}, {}, 'Os vídeos estão sendo gerados.')
    expect(html).toContain('Esta cena não pode mudar agora.')
    expect(html).toMatch(/<textarea[^>]*disabled/)
    expect(html).not.toContain('a imagem nova é criada sozinha')
  })

  it('se o envio não começou, mostra o motivo e libera o botão', () => {
    const html = render({ inputRevision: 2 }, { messages: [
      { id: 'u', role: 'user', text: 'mais escuro', createdAt: '2026-12-25T11:00:00Z', scene: { id: 's' } },
      { id: 'a', role: 'assistant', text: 'Feito.', createdAt: '2026-12-25T11:01:00Z', actions: [{ kind: 'mark_regenerate', status: 'skipped', sceneId: 's', summary: '', error: 'Flow desconectado' }] },
    ] } as never)
    expect(html).toContain('Flow desconectado')
    expect(html).toMatch(/<button(?![^>]*disabled)[^>]*>(?:(?!<\/button>).)*Gerar a nova cena/)
  })
})
