/** Lê as outras montagens do Atlas para que a IA não repita um vídeo já feito. Falha de leitura nunca impede a edição. */
import { editorRepository } from '../../repositories/editorRepository'
import { aiStudioRepository } from '../../repositories/aiStudioRepository'
import type { EditorProject } from '../../../shared/editor/types'
import {
  auditVideoUniqueness,
  extractVideoFingerprint,
  type VideoFingerprint,
  type VideoUniquenessAudit,
} from '../../../shared/editor/videoUniqueness'

/** Mais recentes primeiro: além disso o repertório deixa de ajudar a escolha. */
const MAX_COMPARED_VIDEOS = 80
/** Abaixo disto é rascunho, não uma montagem. */
const MIN_CLIPS = 4

export const artistKeyOf = (project: EditorProject): string | null => project.channelId || project.channelName || null

const fingerprintOf = (project: EditorProject): VideoFingerprint =>
  extractVideoFingerprint({ projectId: project.id, projectName: project.name, artistKey: artistKeyOf(project), timeline: project.timeline })

/** Outra versão da mesma música não conta como outro vídeo; outra faixa do mesmo projeto musical conta. */
function isSameSong(a: EditorProject, b: EditorProject): boolean {
  if (a.musicTrackId && b.musicTrackId) return a.musicTrackId === b.musicTrackId
  return Boolean(a.musicProjectId && a.musicProjectId === b.musicProjectId)
}

/** Outros vídeos montados por este usuário. */
export function readOtherVideos(project: EditorProject, ownerUserId: string): VideoFingerprint[] {
  try {
    const ownersByProject = new Map<string, Set<string>>()
    for (const run of aiStudioRepository.listAllRuns()) {
      for (const id of [run.editorProjectId, run.projectId]) {
        if (id) ownersByProject.set(id, (ownersByProject.get(id) ?? new Set()).add(run.ownerUserId))
      }
    }
    const visible = (candidate: EditorProject) => {
      const owners = ownersByProject.get(candidate.id) ?? (candidate.musicProjectId ? ownersByProject.get(candidate.musicProjectId) : undefined)
      return !owners || owners.has(ownerUserId)
    }
    return editorRepository.listProjects()
      .filter((other) => other.id !== project.id && !isSameSong(project, other) &&
        other.timeline.clips.length >= MIN_CLIPS && visible(other))
      .slice(0, MAX_COMPARED_VIDEOS)
      .map(fingerprintOf)
  } catch {
    return []
  }
}

export function auditProjectUniqueness(project: EditorProject, ownerUserId: string): VideoUniquenessAudit {
  return auditVideoUniqueness(fingerprintOf(project), readOtherVideos(project, ownerUserId))
}
