import type { ProjectCatalogCoverKind } from './projectCatalogCover'
import type { ClipStep } from './projectClipStep'

/** O que já foi preparado para publicar o vídeo (título e thumbnail). */
export type ProjectPublicationReadiness = {
  /** Tem título salvo na publicação, no calendário ou já gerado no pacote de lançamento. */
  hasTitle: boolean
  /** Tem thumbnail real definida (calendário, biblioteca de artes ou pasta do projeto). */
  hasThumbnail: boolean
  /** Há thumbs prontas geradas no pacote de lançamento aguardando escolha como principal. */
  hasThumbCandidates?: boolean
}

export type PublicationCheckItem = {
  id: 'title' | 'thumbnail' | 'schedule'
  label: string
  done: boolean
}

export type PublicationPendingSummary = {
  text: string
  items: PublicationCheckItem[]
}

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
  /** Itens de publicação já prontos (título e thumb), usados para avisar o que falta ao publicar. */
  publication?: ProjectPublicationReadiness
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

/** Em Prontos, vídeos ainda não publicados (que precisam de publicação) aparecem antes dos já publicados. */
export function doneProjectSortRank(project: { scheduledVideoStatus?: string | null }): number {
  return project.scheduledVideoStatus === 'publicado' ? 1 : 0
}

function joinMissingParts(parts: readonly string[]): string {
  if (parts.length === 1) return parts[0]!
  if (parts.length === 2) return `${parts[0]} e ${parts[1]}`
  return `${parts.slice(0, -1).join(', ')} e ${parts[parts.length - 1]}`
}

/**
 * Resume o que falta para publicar um vídeo já pronto (título, thumb e agendamento).
 * Retorna null se o vídeo ainda não está pronto, já foi publicado, se a leitura não foi feita
 * ou se todos os itens já estão prontos.
 */
export function describePublicationPending(
  project: {
    scheduledVideoStatus?: string | null
    scheduledVideoTitle?: string | null
  },
  readiness: ProjectPublicationReadiness | undefined,
  options: { done: boolean; coverKind?: ProjectCatalogCoverKind },
): PublicationPendingSummary | null {
  if (!options.done || !readiness) return null
  if (project.scheduledVideoStatus === 'publicado') return null

  const hasTitle = Boolean(project.scheduledVideoTitle?.trim()) || readiness.hasTitle
  const hasThumbnail = readiness.hasThumbnail || options.coverKind === 'thumbnail'
  const isScheduled = project.scheduledVideoStatus === 'agendando'

  if (hasTitle && hasThumbnail && isScheduled) return null

  const missing: string[] = []
  if (!hasTitle) missing.push('título')
  if (!hasThumbnail) missing.push(readiness.hasThumbCandidates ? 'escolher thumb' : 'thumb')
  if (!isScheduled) missing.push('agendar')

  return {
    text: `Falta ${joinMissingParts(missing)}`,
    items: [
      { id: 'title', label: 'Título', done: hasTitle },
      { id: 'thumbnail', label: 'Thumb', done: hasThumbnail },
      { id: 'schedule', label: isScheduled ? 'Agendado' : 'Agendar', done: isScheduled },
    ],
  }
}
