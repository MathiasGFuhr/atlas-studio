import type { ClipStep } from './projectClipStep'

/** O que já existe de clipe em cada projeto, para separar as listas na tela do cantor. */
export type ClipState = {
  /** Montagem mais recente do Atlas Preview. */
  previewId: string | null
  /** Há show com conteúdo no Live Director. */
  liveShow: boolean
  /** Há vídeo final exportado em disco. */
  exported: boolean
  /** Projeto Flow que só guarda os quadros de uma montagem: aponta para o projeto musical dela. */
  montageOf?: string
  /** Onde a montagem mais recente está. */
  step?: ClipStep
}
export type ClipStates = Record<string, ClipState>

export function splitSingerProjects<T extends { id: string; scheduledVideoStatus?: string | null }>(
  projects: T[],
  inbox: { projectId: string; status: string }[],
  states: ClipStates,
): { fresh: T[]; inProgress: T[]; scheduled: T[]; done: T[] } {
  const inboxStatus = new Map(inbox.map((item) => [item.projectId, item.status]))
  const lists = { fresh: [] as T[], inProgress: [] as T[], scheduled: [] as T[], done: [] as T[] }
  for (const project of projects) {
    const state = states[project.id]
    const status = inboxStatus.get(project.id)
    if (project.scheduledVideoStatus === 'publicado') lists.done.push(project)
    else if (status === 'todo' && !state?.previewId && !state?.liveShow && !state?.exported) lists.fresh.push(project)
    else if (project.scheduledVideoStatus === 'agendando') lists.scheduled.push(project)
    else if (status === 'done' || state?.exported) lists.done.push(project)
    else lists.inProgress.push(project)
  }
  return lists
}

/** Vídeo pronto (publicado, exportado em disco ou marcado como pronto), mesmo enquanto está em Agendados. */
export function isProjectVideoDone(
  project: { id: string; scheduledVideoStatus?: string | null },
  inbox: { projectId: string; status: string }[],
  states: ClipStates,
): boolean {
  if (project.scheduledVideoStatus === 'publicado') return true
  if (states[project.id]?.exported) return true
  return inbox.some((item) => item.projectId === project.id && item.status === 'done')
}
