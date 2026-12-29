import { describe, expect, it, vi } from 'vitest'
import type { PreviewProject, PreviewScene } from '../../../shared/atlasPreview/contracts'
import type { PreviewAiChatMessage } from '../../../shared/atlasPreview/chat'
import { lastSceneAsk, lastSceneReply, revisionWhenSceneFree, revisionWhenTargetFree, sceneRequestPhase, sceneRequestProblem } from './sceneRequest'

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

  it('diz por que o pedido não entrou, sem código', () => {
    const reply = (actions: PreviewAiChatMessage['actions']) => ({ ...message('assistant', 'x'), actions })
    const video = { kind: 'update_scene', status: 'skipped', summary: 'A alteração não foi aplicada.', error: 'Os vídeos estão em produção.' } as const
    expect(sceneRequestProblem(reply([video]), 's')).toBe('A alteração não foi aplicada. Os vídeos estão em produção.')
    expect(sceneRequestProblem(reply([{ ...video, error: 'campo imagePrompt' }]), 's')).toBe('A alteração não foi aplicada.')
    expect(sceneRequestProblem(reply([{ ...video, sceneId: 'outra' }]), 's')).toBeNull()
    expect(sceneRequestProblem(reply([{ ...video, status: 'applied', error: undefined }]), 's')).toBeNull()
    expect(sceneRequestProblem(null, 's')).toBeNull()
  })

  it('novo pedido na mesma cena espera a imagem em criação e usa a revisão de depois', async () => {
    const project = (revision: number, status?: string) =>
      ({ revision, scenes: [scene(status ? { generation: { status } as PreviewScene['generation'] } : {})] }) as unknown as PreviewProject
    const load = vi.fn().mockResolvedValueOnce(project(3, 'queued')).mockResolvedValueOnce(project(3, 'running')).mockResolvedValue(project(4, 'ready'))
    expect(await revisionWhenSceneFree(load, 's', 1)).toBe(4)
    expect(load).toHaveBeenCalledTimes(3)
    // Pedido do clipe inteiro, imagem sem confirmação e Flow parado não seguram a fila.
    expect(await revisionWhenSceneFree(async () => project(5, 'running'), null, 1)).toBe(5)
    expect(await revisionWhenSceneFree(async () => project(6, 'uncertain'), 's', 1)).toBe(6)
    expect(await revisionWhenSceneFree(async () => project(7, 'queued'), 's', 1, 5)).toBe(7)
  })

  it('oferece lembrar o último pedido desta cena, mesmo antes da resposta', () => {
    const chat = [{ ...message('user', '2026-12-25T11:00:00Z', 's'), text: 'banda de frente' }, message('assistant', '2026-12-25T11:01:00Z'), { ...message('user', '2026-12-25T11:02:00Z', 'outra'), text: 'mais luz' }]
    expect(lastSceneAsk(chat, [], 's')).toBe('banda de frente')
    expect(lastSceneAsk(chat, [{ sceneId: 's', text: 'mais perto' }, { sceneId: 'outra', text: 'x' }], 's')).toBe('mais perto')
    expect(lastSceneAsk(chat, [], 'nova')).toBeNull()
  })

  it('novo pedido na mesma referência do Visual espera ela terminar e usa a revisão nova', async () => {
    const project = (revision: number, status: string) =>
      ({ revision, scenes: [], automation: { references: [{ key: 'singer', status }] } }) as unknown as PreviewProject
    const load = vi.fn().mockResolvedValueOnce(project(2, 'running')).mockResolvedValue(project(3, 'ready'))
    expect(await revisionWhenTargetFree(load, { sceneId: null, referenceKey: 'singer' }, 1)).toBe(3)
    expect(load).toHaveBeenCalledTimes(2)
  })
})
