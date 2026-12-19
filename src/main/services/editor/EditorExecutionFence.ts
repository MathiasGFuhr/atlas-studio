/** Projeção efêmera do trabalho realmente em voo nesta instância.
 * O término visual do chat não equivale ao término do executor. Não persiste nem prova
 * quiescência remota; um reinício ou job externo requer reconciliação adicional.
 */
const entries = new Map<string, Set<string>>()
export function trackEditorExecution(projectId: string, executionId: string): () => void {
  if (!projectId || !executionId) return () => undefined
  const active = entries.get(projectId) ?? new Set<string>()
  active.add(executionId); entries.set(projectId,active)
  let released = false
  return () => {
    if (released) return
    released = true
    active.delete(executionId)
    if (!active.size && entries.get(projectId)===active) entries.delete(projectId)
  }
}
export function countEditorExecutions(projectId: string, exceptId?: string): number {
  const active=entries.get(projectId)
  return active ? active.size-(exceptId && active.has(exceptId) ? 1 : 0) : 0
}
