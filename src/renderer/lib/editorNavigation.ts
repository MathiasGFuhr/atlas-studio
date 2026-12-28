import { productionOrigin, productionPath } from '@shared/productionCenter'

/** Grupo da galeria do Editor para montagens sem cantor. */
export const EDITOR_OTHER_GROUP_ID = '__outros__'

/** O cantor aberto na galeria fica na rota, para sobreviver à troca de tela; o projeto de origem também, para haver volta. */
export function editorGalleryPath(groupId?: string | null, productionId?: string | null): string {
  const path = groupId ? '/editor?' + new URLSearchParams({ cantor: groupId }).toString() : '/editor'
  return productionId ? productionOrigin(path, productionId) : path
}

/** Para onde o "voltar" da montagem leva: a origem, a central do projeto ou o cantor dela. */
export function editorBackTarget({ returnState, productionId, channelId }: {
  returnState: unknown
  productionId: string | null
  channelId?: string | null
}): string {
  const origin = (returnState as { voltar?: unknown } | null)?.voltar
  if (typeof origin === 'string' && origin.startsWith('/')) return origin
  if (productionId) return productionPath(productionId, 'editor')
  return editorGalleryPath(channelId?.trim() || EDITOR_OTHER_GROUP_ID)
}

/** `idx` é a posição que o roteador grava no histórico do navegador. */
export function canGoBack(historyState: unknown): boolean {
  return ((historyState as { idx?: number } | null)?.idx ?? 0) > 0
}
