/**
 * Vários campos gravam só ao perder o foco, e fechar a janela não dispara isso.
 * Tirar o foco antes de sair roda o mesmo salvamento da tela.
 */
export function saveFocusedFieldOnClose(win: EventTarget & { document: { activeElement: unknown } }): () => void {
  const blur = () => (win.document.activeElement as { blur?: () => void } | null)?.blur?.()
  win.addEventListener('beforeunload', blur)
  return () => win.removeEventListener('beforeunload', blur)
}
