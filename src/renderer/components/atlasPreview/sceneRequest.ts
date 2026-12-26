import { displayImage, type PreviewScene } from '../../../shared/atlasPreview/contracts'
import type { PreviewAiChatMessage } from '../../../shared/atlasPreview/chat'

/** Texto, câmera ou referências mudaram depois da última imagem: a cena pede uma nova. */
export function hasNewSceneText(scene: PreviewScene): boolean {
  return scene.images.length > 0 && displayImage(scene)?.inputRevision !== scene.inputRevision
}

/** Resposta da IA ao último pedido feito para esta cena, se veio depois da última imagem. */
export function lastSceneReply(messages: readonly PreviewAiChatMessage[], scene: PreviewScene): PreviewAiChatMessage | null {
  const asked = messages.reduce((found, m, i) => (m.role === 'user' && m.scene?.id === scene.id ? i : found), -1)
  const reply = asked < 0 ? undefined : messages[asked + 1]
  if (reply?.role !== 'assistant') return null
  const newest = Math.max(0, ...scene.images.map((i) => Date.parse(i.createdAt) || 0))
  return Date.parse(reply.createdAt) > newest ? reply : null
}

/** Último pedido feito para esta cena, respondido ou ainda na fila: é o que pode virar regra do Atlas Neural. */
export function lastSceneAsk(messages: readonly PreviewAiChatMessage[], jobs: readonly { sceneId: string | null; text: string }[], sceneId: string): string | null {
  return jobs.filter((j) => j.sceneId === sceneId).at(-1)?.text
    ?? messages.filter((m) => m.role === 'user' && m.scene?.id === sceneId).at(-1)?.text
    ?? null
}

export type SceneRequestPhase = 'first' | 'ask' | 'writing' | 'ready' | 'unchanged'

/**
 * Pedir, esperar o texto novo e só então gerar. `ready` e `first` liberam o botão de gerar.
 * `typed`: o usuário escreveu o texto da cena à mão.
 */
export function sceneRequestPhase(scene: PreviewScene, state: { writing: boolean; typed: boolean; replied: boolean }): SceneRequestPhase {
  if (state.writing) return 'writing'
  if (!scene.images.length) return 'first'
  if (state.typed || hasNewSceneText(scene)) return 'ready'
  return state.replied ? 'unchanged' : 'ask'
}
