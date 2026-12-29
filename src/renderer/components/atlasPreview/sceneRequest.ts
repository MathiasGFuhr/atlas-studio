import { displayImage, type PreviewProject, type PreviewReferenceJob, type PreviewScene } from '../../../shared/atlasPreview/contracts'
import type { PreviewAiChatMessage } from '../../../shared/atlasPreview/chat'

/** Texto, câmera ou referências mudaram depois da última imagem: a cena pede uma nova. */
export function hasNewSceneText(scene: PreviewScene): boolean {
  return scene.images.length > 0 && displayImage(scene)?.inputRevision !== scene.inputRevision
}

/** A imagem está a caminho e termina sozinha. Sem confirmação do Flow (`uncertain`) depende da pessoa. */
export const sceneCreating = (scene: PreviewScene): boolean => scene.generation?.status === 'queued' || scene.generation?.status === 'running'
/** A referência visual está sendo gerada no Flow. */
export const referenceCreating = (job: PreviewReferenceJob): boolean => job.status === 'queued' || job.status === 'running'

const MAX_IMAGE_WAIT_MS = 5 * 60_000
/**
 * O pedido cria a imagem sozinho, então o pedido seguinte da mesma cena espera ela terminar em vez de ser recusado.
 * Devolve a revisão de agora. Com o Flow parado, desiste de esperar e deixa o Atlas explicar o motivo.
 */
export async function revisionWhenSceneFree(load: () => Promise<PreviewProject>, sceneId: string | null, pollMs = 2000, maxMs = MAX_IMAGE_WAIT_MS): Promise<number> {
  return revisionWhenTargetFree(load, { sceneId, referenceKey: null }, pollMs, maxMs)
}

/** Espera a cena ou referência-alvo terminar a geração atual antes de enviar o próximo pedido da fila. */
export async function revisionWhenTargetFree(
  load: () => Promise<PreviewProject>,
  target: { sceneId: string | null; referenceKey: string | null },
  pollMs = 2000,
  maxMs = MAX_IMAGE_WAIT_MS,
): Promise<number> {
  const limit = Date.now() + maxMs
  for (;;) {
    const project = await load()
    const sceneBusy = target.sceneId ? Boolean(project.scenes.find((s) => s.id === target.sceneId && sceneCreating(s))) : false
    const refBusy = target.referenceKey ? Boolean(project.automation?.references.find((r) => r.key === target.referenceKey && referenceCreating(r))) : false
    if ((!sceneBusy && !refBusy) || Date.now() >= limit) return project.revision
    await new Promise((resolve) => setTimeout(resolve, pollMs))
  }
}

/** Resposta da IA ao último pedido feito para esta cena, se veio depois da última imagem. */
export function lastSceneReply(messages: readonly PreviewAiChatMessage[], scene: PreviewScene): PreviewAiChatMessage | null {
  const asked = messages.reduce((found, m, i) => (m.role === 'user' && m.scene?.id === scene.id ? i : found), -1)
  const reply = asked < 0 ? undefined : messages[asked + 1]
  if (reply?.role !== 'assistant') return null
  const newest = Math.max(0, ...scene.images.map((i) => Date.parse(i.createdAt) || 0))
  return Date.parse(reply.createdAt) > newest ? reply : null
}

/** Por que o pedido não entrou nesta cena, ou null se nada foi recusado. O nome do campo inválido não diz nada a quem pediu. */
export function sceneRequestProblem(reply: PreviewAiChatMessage | null, sceneId: string): string | null {
  const refused = reply?.actions?.find((a) => a.status === 'skipped' && a.error && (!a.sceneId || a.sceneId === sceneId))
  if (!refused) return null
  return [refused.summary, /^campo /.test(refused.error!) ? '' : refused.error].filter(Boolean).join(' ')
}

/** Último pedido feito para esta cena, respondido ou ainda na fila: é o que pode virar regra do Atlas Neural. */
export function lastSceneAsk(messages: readonly PreviewAiChatMessage[], jobs: readonly { sceneId: string | null; text: string }[], sceneId: string): string | null {
  return jobs.filter((j) => j.sceneId === sceneId).at(-1)?.text
    ?? messages.filter((m) => m.role === 'user' && m.scene?.id === sceneId).at(-1)?.text
    ?? null
}

export type SceneRequestPhase = 'first' | 'ask' | 'writing' | 'ready' | 'unchanged'

/**
 * Pedir já cria a imagem. `ready` (texto escrito à mão ou envio que falhou) e `first` liberam o botão de gerar.
 * `typed`: o usuário escreveu o texto da cena à mão.
 */
export function sceneRequestPhase(scene: PreviewScene, state: { writing: boolean; typed: boolean; replied: boolean }): SceneRequestPhase {
  if (state.writing) return 'writing'
  if (!scene.images.length) return 'first'
  if (state.typed || hasNewSceneText(scene)) return 'ready'
  return state.replied ? 'unchanged' : 'ask'
}
