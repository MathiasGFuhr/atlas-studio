import { describe, expect, it } from 'vitest'
import type { PreviewScene } from '../../../shared/atlasPreview/contracts'
import type { PreviewAiChatMessage } from '../../../shared/atlasPreview/chat'
import { lastSceneAsk, lastSceneReply, sceneRequestPhase } from './sceneRequest'

const scene = (over: Partial<PreviewScene> = {}): PreviewScene =>
  ({ id: 's', inputRevision: 1, chosenImageId: 'i', images: [{ id: 'i', inputRevision: 1, createdAt: '2026-12-25T10:00:00Z' }], ...over }) as unknown as PreviewScene
const idle = { writing: false, typed: false, replied: false }
const message = (role: 'user' | 'assistant', createdAt: string, sceneId?: string): PreviewAiChatMessage =>
  ({ id: createdAt, role, text: role, createdAt, ...(sceneId ? { scene: { id: sceneId } } : {}) }) as PreviewAiChatMessage

describe('pedido de mudança da cena', () => {
  it('trava a geração até existir um texto novo', () => {
    expect(sceneRequestPhase(scene(), idle)).toBe('ask')
    expect(sceneRequestPhase(scene(), { ...idle, writing: true })).toBe('writing')
    expect(sceneRequestPhase(scene({ inputRevision: 2 }), idle)).toBe('ready')
  })

  it('trava enquanto a IA escreve, mesmo com um texto novo anterior', () => {
    expect(sceneRequestPhase(scene({ inputRevision: 2 }), { ...idle, writing: true })).toBe('writing')
  })

  it('resposta sem texto novo não libera a geração', () => {
    expect(sceneRequestPhase(scene(), { ...idle, replied: true })).toBe('unchanged')
  })

  it('texto escrito à mão e cena sem imagem podem gerar', () => {
    expect(sceneRequestPhase(scene(), { ...idle, typed: true })).toBe('ready')
    expect(sceneRequestPhase(scene({ images: [], chosenImageId: null }), idle)).toBe('first')
  })

  it('volta a travar quando a imagem nova chega', () => {
    const images = [...scene().images, { id: 'n', inputRevision: 2, createdAt: '2026-12-25T12:00:00Z' }] as PreviewScene['images']
    const done = scene({ inputRevision: 2, chosenImageId: null, images })
    expect(sceneRequestPhase(done, idle)).toBe('ask')
    expect(lastSceneReply([message('user', '2026-12-25T11:00:00Z', 's'), message('assistant', '2026-12-25T11:01:00Z')], done)).toBeNull()
  })

  it('mostra só a resposta desta cena', () => {
    const chat = [message('user', '2026-12-25T11:00:00Z', 's'), message('assistant', '2026-12-25T11:01:00Z'), message('user', '2026-12-25T11:02:00Z', 'outra'), message('assistant', '2026-12-25T11:03:00Z')]
    expect(lastSceneReply(chat, scene())?.createdAt).toBe('2026-12-25T11:01:00Z')
    expect(lastSceneReply(chat, scene({ id: 'x' }))).toBeNull()
  })

  it('oferece lembrar o último pedido desta cena, mesmo antes da resposta', () => {
    const chat = [{ ...message('user', '2026-12-25T11:00:00Z', 's'), text: 'banda de frente' }, message('assistant', '2026-12-25T11:01:00Z'), { ...message('user', '2026-12-25T11:02:00Z', 'outra'), text: 'mais luz' }]
    expect(lastSceneAsk(chat, [], 's')).toBe('banda de frente')
    expect(lastSceneAsk(chat, [{ sceneId: 's', text: 'mais perto' }, { sceneId: 'outra', text: 'x' }], 's')).toBe('mais perto')
    expect(lastSceneAsk(chat, [], 'nova')).toBeNull()
  })
})
